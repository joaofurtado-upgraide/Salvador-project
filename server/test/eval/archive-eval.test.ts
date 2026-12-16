import { readFile } from "node:fs/promises";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { FakeEmbedder } from "../../src/embeddings/fake.js";
import {
  assertEmptyArchive,
  hybridSearch,
  indexCorpus,
  loadCorpus,
  readCorpus,
  readQuestions,
  resultsPath,
  runArchiveEval,
  textSearch,
} from "../../src/eval/archive-eval.js";
import { createMigratedDatabase, type TestDatabase } from "../helpers/db.js";
import { contar, openAppDb } from "../helpers/domain.js";

let tdb: TestDatabase;
let h: ReturnType<typeof openAppDb>;
let idMap: Map<string, string>;

beforeAll(async () => {
  tdb = await createMigratedDatabase();
  h = openAppDb(tdb.appUrl);
  idMap = await loadCorpus(h.db, await readCorpus());
}, 120_000);
afterAll(async () => {
  await h.pool.end();
  await tdb.drop();
});

describe("conjunto de avaliação do arquivo", () => {
  it("o corpus e as perguntas respeitam os limites do plano", async () => {
    const docs = await readCorpus();
    const perguntas = await readQuestions();
    expect(docs.length).toBeGreaterThanOrEqual(20);
    expect(docs.length).toBeLessThanOrEqual(30);
    expect(new Set(docs.map((d) => d.id)).size).toBe(docs.length);
    expect(docs.some((d) => d.language === "en")).toBe(true);
    expect(docs.some((d) => d.kind === "nota")).toBe(true);
    expect(perguntas.length).toBeGreaterThanOrEqual(30);
    expect(perguntas.length).toBeLessThanOrEqual(55);
    expect(perguntas.filter((q) => q.expected.length === 0).length).toBeGreaterThanOrEqual(20);
    const ids = new Set(docs.map((d) => d.id));
    for (const q of perguntas) for (const e of q.expected) expect(ids.has(e), q.id).toBe(true);
  });

  it("recusa correr numa base que já tem documentos ou notas", async () => {
    await expect(assertEmptyArchive(h.db)).rejects.toThrow(/base vazia/);
    const vazia = await createMigratedDatabase();
    const outra = openAppDb(vazia.appUrl);
    try {
      await expect(assertEmptyArchive(outra.db)).resolves.toBeUndefined();
    } finally {
      await outra.pool.end();
      await vazia.drop();
    }
  }, 60_000);

  it("carrega documentos e notas pelos caminhos do arquivo", async () => {
    const docs = await readCorpus();
    const notas = docs.filter((d) => d.kind === "nota").length;
    expect(idMap.size).toBe(docs.length);
    expect(await contar(h.db, "arquivo.note")).toBe(notas);
    expect(await contar(h.db, "arquivo.document")).toBe(docs.length - notas);
    expect(await contar(h.db, "arquivo.archive_text")).toBe(docs.length);
    expect(await contar(h.db, "factos.lab_marker")).toBe(0);
  });

  it("a baseline de texto é igual à gravada em results/text.json", async () => {
    const resultado = await runArchiveEval({
      mode: "text",
      questions: await readQuestions(),
      search: textSearch(h.db, idMap),
    });
    const gravado: unknown = JSON.parse(await readFile(resultsPath("text"), "utf8"));
    expect(resultado).toEqual(gravado);
  });

  it("hybrid com o embedder fake é igual ao gravado em results/hybrid-fake.json", async () => {
    const embedder = new FakeEmbedder();
    expect(await indexCorpus(h.db, embedder)).toBeGreaterThan(0);
    const distances: Record<string, string[]> = {};
    const resultado = await runArchiveEval({
      mode: "hybrid-fake",
      questions: await readQuestions(),
      search: hybridSearch(h.db, idMap, { embedder }, distances),
      embedder: { driver: "fake", ...embedder.info },
      distances,
    });
    const gravado: unknown = JSON.parse(await readFile(resultsPath("hybrid", "fake"), "utf8"));
    expect(resultado).toEqual(gravado);
  });
});
