import { readFile } from "node:fs/promises";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Ajv, addFormats } from "@modelcontextprotocol/server/validators/ajv";
import { loadConfig } from "../../src/config.js";
import { createApp } from "../../src/http/app.js";
import { novaChave, rpc } from "../helpers/mcp.js";
import { GENERATOR_VERSION } from "../../src/seed/generate.js";
import {
  buildDataset,
  canonicalJson,
  DATASET_ANCHOR,
  DATASET_PATH,
  datasetKey,
  readCalls,
  serializeDataset,
  type Dataset,
} from "../../src/seed/dataset.js";
import { TOOLS } from "../../src/mcp/tools/index.js";
import { createMigratedDatabase, type TestDatabase } from "../helpers/db.js";
import { openAppDb } from "../helpers/domain.js";

describe("chave canónica", () => {
  it("ordena as chaves recursivamente e não usa espaços", () => {
    expect(canonicalJson({ b: 1, a: { d: [2, { z: 1, y: null }], c: "x" } })).toBe(
      '{"a":{"c":"x","d":[2,{"y":null,"z":1}]},"b":1}',
    );
    expect(datasetKey("get_today", {})).toBe("get_today|{}");
    expect(datasetKey("get_labs", { view: "history", marker: "x" })).toBe(
      'get_labs|{"marker":"x","view":"history"}',
    );
  });
});

describe("dataset embutido", () => {
  let tdb: TestDatabase;
  let h: ReturnType<typeof openAppDb>;
  let gerado: Dataset;
  beforeAll(async () => {
    tdb = await createMigratedDatabase();
    h = openAppDb(tdb.appUrl);
    gerado = await buildDataset(h.db);
  }, 180_000);
  afterAll(async () => {
    await h.pool.end();
    await tdb.drop();
  });

  it("calls.json só usa ferramentas de leitura e a âncora do dataset", async () => {
    const calls = await readCalls();
    expect(calls.anchor).toBe(DATASET_ANCHOR);
    const leitura = new Set(
      TOOLS.filter((t) => t.annotations.readOnlyHint === true).map((t) => t.name),
    );
    for (const c of calls.calls) {
      expect(leitura.has(c.tool), c.tool).toBe(true);
      if (c.for_each) expect(leitura.has(c.for_each.call.tool)).toBe(true);
    }
  });

  it("cada resposta valida contra o outputSchema da ferramenta", async () => {
    const { key, sha256 } = novaChave();
    const app = createApp({
      config: loadConfig({ NODE_ENV: "test", MCP_API_KEY_SHA256: sha256 }),
      db: h.db,
    });
    const lista = await rpc(app, key, "tools/list");
    const schemas = new Map<string, Record<string, unknown>>(
      lista.body.result.tools.map((t: { name: string; outputSchema: Record<string, unknown> }) => [
        t.name,
        t.outputSchema,
      ]),
    );
    const ajv = new Ajv({ strict: false });
    addFormats(ajv);
    expect(gerado.generator_version).toBe(GENERATOR_VERSION);
    expect(gerado.anchor).toBe(DATASET_ANCHOR);
    const entradas = Object.entries(gerado.responses);
    expect(entradas.length).toBeGreaterThan(40);
    for (const [k, v] of entradas) {
      const tool = k.slice(0, k.indexOf("|"));
      const esquema = schemas.get(tool);
      expect(esquema, k).toBeDefined();
      const semMeta = { ...esquema! };
      delete semMeta["$schema"];
      const validar = ajv.compile(semMeta);
      expect(validar(v), `${k}: ${ajv.errorsText(validar.errors)}`).toBe(true);
      const args = JSON.parse(k.slice(k.indexOf("|") + 1)) as Record<string, unknown>;
      expect(datasetKey(tool, args)).toBe(k);
    }
  });

  it("cada entrada de calls.json produziu resposta e há um get_document por documento listado", async () => {
    const calls = await readCalls();
    for (const c of calls.calls.filter((x) => !x.for_each)) {
      expect(gerado.responses[datasetKey(c.tool, c.args)], c.tool).toBeDefined();
    }
    const lista = gerado.responses[datasetKey("list_documents", {})] as { documents: unknown[] };
    const docs = Object.keys(gerado.responses).filter((k) => k.startsWith("get_document|"));
    expect(docs.length).toBe(lista.documents.length);
    const labs = Object.keys(gerado.responses).filter(
      (k) => k.startsWith("get_labs|") && k.includes("marker"),
    );
    expect(labs.length).toBeGreaterThan(0);
  });

  it("cobre os cinco ecrãs", () => {
    const ferramentas = new Set(Object.keys(gerado.responses).map((k) => k.split("|")[0]));
    for (const t of [
      "get_today",
      "get_metrics",
      "get_labs",
      "get_intakes",
      "get_supplement_changes",
      "list_documents",
      "get_document",
    ]) {
      expect(ferramentas.has(t), t).toBe(true);
    }
  });

  it("o ficheiro está atualizado face ao gerador e tem menos de 2 MB", async () => {
    const atual = await readFile(DATASET_PATH, "utf8");
    expect(atual.length).toBeLessThan(2_000_000);
    expect(serializeDataset(gerado)).toBe(atual);
  });

  it("gerar duas vezes dá o mesmo resultado", async () => {
    const tdb2 = await createMigratedDatabase();
    const h2 = openAppDb(tdb2.appUrl);
    try {
      const outra = await buildDataset(h2.db);
      expect(serializeDataset(outra)).toBe(serializeDataset(gerado));
    } finally {
      await h2.pool.end();
      await tdb2.drop();
    }
  }, 180_000);
});
