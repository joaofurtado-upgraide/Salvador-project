// `pnpm eval:archive [--mode text] [--out ficheiro]`: arranca um Postgres descartável
// (Testcontainers, precisa de Docker; ou TEST_DATABASE_URL, uma base vazia), carrega o corpus
// fictício, corre as perguntas e escreve results/<modo>.json.

import { mkdir, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { PostgreSqlContainer } from "@testcontainers/postgresql";
import { createDb } from "../db/db.js";
import { migrate, setAppRolePassword } from "../db/migrate.js";
import { createPool } from "../db/pool.js";
import {
  EVAL_MODES,
  loadCorpus,
  readCorpus,
  readQuestions,
  resultsPath,
  runArchiveEval,
  serializeResult,
  assertEmptyArchive,
  hybridSearch,
  indexCorpus,
  textSearch,
} from "./archive-eval.js";
import { loadConfig } from "../config.js";
import { createEmbedder, ragSearchDeps } from "../embeddings/index.js";

process.env["LOG_LEVEL"] ??= "warn";
const APP_PASSWORD = "eval-archive";

function comCredenciais(url: string, user: string, password: string): string {
  const u = new URL(url);
  u.username = user;
  u.password = password;
  return u.toString();
}

function argumento(nome: string): string | undefined {
  const i = process.argv.indexOf(nome);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

async function main(): Promise<void> {
  const mode = argumento("--mode") ?? "text";
  if (!(EVAL_MODES as readonly string[]).includes(mode)) {
    throw new Error(`Modo desconhecido: ${mode} (disponíveis: ${EVAL_MODES.join(", ")}).`);
  }
  const driver = argumento("--driver") ?? "fake";
  if (!["fake", "local", "voyage"].includes(driver)) {
    throw new Error(`Driver desconhecido: ${driver} (fake, local ou voyage).`);
  }
  const out = argumento("--out") ?? resultsPath(mode, driver);
  const externa = process.env["TEST_DATABASE_URL"];
  const container = externa
    ? undefined
    : await new PostgreSqlContainer("pgvector/pgvector:pg17").start();
  try {
    const owner = externa ?? (container as NonNullable<typeof container>).getConnectionUri();
    await migrate(owner);
    await setAppRolePassword(owner, APP_PASSWORD);
    const pool = createPool(comCredenciais(owner, "hh_app", APP_PASSWORD), 4);
    try {
      const db = createDb(pool);
      await assertEmptyArchive(db);
      const idMap = await loadCorpus(db, await readCorpus());
      let search = textSearch(db, idMap);
      let nome = mode;
      let embedderInfo: Record<string, string> | undefined;
      const distances: Record<string, string[]> = {};
      if (mode === "hybrid") {
        const config = loadConfig({ ...process.env, EMBEDDINGS_DRIVER: driver });
        const embedder = createEmbedder(config);
        // --max-distance <n|none> sobrepõe o limiar da configuração (calibração).
        const forcado = argumento("--max-distance");
        const rag = ragSearchDeps(config, embedder);
        if (forcado === "none") delete rag.maxDistance;
        else if (forcado !== undefined) rag.maxDistance = Number(forcado);
        const t0 = Date.now();
        const pedacos = await indexCorpus(db, embedder);
        process.stdout.write(`Indexados ${pedacos} pedaços em ${Date.now() - t0} ms.\n`);
        nome = `hybrid-${driver}`;
        embedderInfo = { driver, ...(embedder.info ?? { model: embedder.model }) };
        const perguntas = await readQuestions();
        const varrer = argumento("--sweep");
        if (varrer) {
          // Corre a avaliação para vários limiares (o corpus indexa-se uma só vez).
          process.stdout.write(
            "| tau | recall@5 | MRR | FP | respondíveis falhadas |\n|---|---|---|---|---|\n",
          );
          for (const v of ["none", ...varrer.split(",")]) {
            const r2 = { ...rag };
            if (v === "none") delete r2.maxDistance;
            else r2.maxDistance = Number(v);
            const r = await runArchiveEval({
              mode: nome,
              questions: perguntas,
              search: hybridSearch(db, idMap, r2),
            });
            const falhadas = r.failed.filter((f) => f.reason === "missed").length;
            process.stdout.write(
              `| ${v} | ${r.metrics.recall_at_5} | ${r.metrics.mrr} | ${r.metrics.no_answer_false_positive_rate} | ${falhadas} |\n`,
            );
          }
          return;
        }
        search = hybridSearch(db, idMap, rag, distances);
        await embedder.embed([perguntas[0]?.query ?? "x"], "query");
        const medidas: number[] = [];
        for (const q of perguntas) {
          const t = performance.now();
          await embedder.embed([q.query], "query");
          medidas.push(performance.now() - t);
        }
        medidas.sort((x, y) => x - y);
        const media = medidas.reduce((x, y) => x + y, 0) / medidas.length;
        process.stdout.write(
          `Embedding da pergunta (${driver}, ${medidas.length} perguntas): média ${media.toFixed(1)} ms, p50 ${(medidas[Math.floor(medidas.length / 2)] as number).toFixed(1)} ms, p95 ${(medidas[Math.floor(medidas.length * 0.95)] as number).toFixed(1)} ms. Limiar: ${rag.maxDistance ?? "nenhum"}.\n`,
        );
      }
      const resultado = await runArchiveEval({
        mode: nome,
        questions: await readQuestions(),
        search,
        embedder: embedderInfo,
        distances: mode === "hybrid" ? distances : undefined,
      });
      await mkdir(dirname(out), { recursive: true });
      await writeFile(out, serializeResult(resultado), "utf8");
      process.stdout.write(
        `Avaliação "${nome}" escrita em ${out}: ${JSON.stringify(resultado.metrics)} (${resultado.failed.length} falhadas).\n`,
      );
    } finally {
      await pool.end();
    }
  } finally {
    await container?.stop();
  }
}

main().catch((erro: unknown) => {
  process.stderr.write(`Falha na avaliação (${erro instanceof Error ? erro.message : "erro"}).\n`);
  process.exitCode = 1;
});
