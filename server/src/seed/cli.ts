// CLI do gerador: `seed:staging` carrega a base; `seed:export` escreve o dataset de UI.

import { mkdir, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { loadConfig } from "../config.js";
import { closePool, getPool } from "../db/pool.js";
import { createDb, type Db } from "../db/db.js";
import { OperatorError } from "../domain/errors.js";
import { errorCode, log } from "../log.js";
import { buildExport } from "./export.js";
import { generate } from "./generate.js";
import { loadSeed, type LoadResult } from "./load.js";

export const DEFAULT_SEED = "health-hub-staging";

export interface CliArgs {
  command: "staging" | "export";
  seed: string;
  anchor: string;
  out?: string;
}

/** Data de hoje em Europe/Lisbon (YYYY-MM-DD). */
export function todayLisbon(now: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Lisbon",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
}

export function parseArgs(argv: string[]): CliArgs {
  const [command, ...resto] = argv;
  if (command !== "staging" && command !== "export") {
    throw new OperatorError("Comando desconhecido. Usar: staging | export");
  }
  const args: CliArgs = { command, seed: DEFAULT_SEED, anchor: todayLisbon() };
  for (let i = 0; i < resto.length; i += 2) {
    const nome = resto[i];
    const valor = resto[i + 1];
    if (valor === undefined) throw new OperatorError(`Falta o valor de ${nome}.`);
    if (nome === "--seed") args.seed = valor;
    else if (nome === "--anchor") args.anchor = valor;
    else if (nome === "--out") args.out = valor;
    else throw new OperatorError(`Opção desconhecida: ${nome}`);
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(args.anchor)) {
    throw new OperatorError("--anchor tem de ser YYYY-MM-DD.");
  }
  return args;
}

export interface StagingOptions {
  db: Db;
  seed: string;
  anchor: string;
  nodeEnv: string | undefined;
}

export async function runStaging(o: StagingOptions): Promise<LoadResult> {
  if (o.nodeEnv === "production") {
    throw new OperatorError(
      "Recuso correr o seed em produção: só serve o staging, com dados gerados.",
    );
  }
  return loadSeed(o.db, generate({ seed: o.seed, anchorDate: o.anchor }));
}

function escrever(linha: string): void {
  process.stdout.write(`${linha}\n`);
}

async function main(argv: string[]): Promise<void> {
  const args = parseArgs(argv);
  if (args.command === "export") {
    if (!args.out) throw new OperatorError("Falta --out <ficheiro>.");
    const saida = buildExport(generate({ seed: args.seed, anchorDate: args.anchor }));
    const destino = resolve(args.out);
    await mkdir(dirname(destino), { recursive: true });
    await writeFile(destino, `${JSON.stringify(saida, null, 2)}\n`, "utf8");
    escrever(`Dataset de UI escrito em ${destino} (${saida.days.length} dias).`);
    return;
  }
  const config = loadConfig();
  if (config.NODE_ENV === "production") {
    throw new OperatorError(
      "Recuso correr o seed em produção: só serve o staging, com dados gerados.",
    );
  }
  try {
    const r = await runStaging({
      db: createDb(getPool(config)),
      seed: args.seed,
      anchor: args.anchor,
      nodeEnv: config.NODE_ENV,
    });
    if (r.status === "already") {
      escrever(
        "O seed já estava carregado com este seed e versão (a âncora só conta numa carga nova). Nada a fazer.",
      );
    } else {
      escrever(`Seed carregado (âncora ${args.anchor}).`);
      for (const [tabela, n] of Object.entries(r.counts)) escrever(`  ${tabela}: ${n}`);
    }
  } finally {
    await closePool();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).catch((erro: unknown) => {
    // Terminal do operador: só mensagens nossas (OperatorError); de resto, só o código estável.
    const msg =
      erro instanceof OperatorError ? erro.message : `Falha no seed (${errorCode(erro)}).`;
    process.stderr.write(`${msg}\n`);
    log.error("seed.cli_failed", { error_code: errorCode(erro) });
    process.exitCode = 1;
  });
}
