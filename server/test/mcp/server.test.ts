import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadConfig } from "../../src/config.js";
import { createApp } from "../../src/http/app.js";
import { createMigratedDatabase, type TestDatabase } from "../helpers/db.js";
import { openAppDb } from "../helpers/domain.js";
import { INIT_PARAMS, novaChave, rpc } from "../helpers/mcp.js";

const { key, sha256 } = novaChave();
let tdb: TestDatabase;
let h: ReturnType<typeof openAppDb>;
let app: ReturnType<typeof createApp>;

beforeAll(async () => {
  tdb = await createMigratedDatabase();
  h = openAppDb(tdb.appUrl);
  app = createApp({
    config: loadConfig({ NODE_ENV: "test", MCP_API_KEY_SHA256: sha256 }),
    db: h.db,
  });
});
afterAll(async () => {
  await h.pool.end();
  await tdb.drop();
});

interface Ferramenta {
  name: string;
  title?: string;
  description?: string;
  annotations?: {
    readOnlyHint?: boolean;
    destructiveHint?: boolean;
    idempotentHint?: boolean;
    openWorldHint?: boolean;
  };
  inputSchema: unknown;
  outputSchema?: unknown;
}

async function ferramentas(): Promise<Ferramenta[]> {
  const r = await rpc(app, key, "tools/list");
  expect(r.status).toBe(200);
  return r.body.result.tools as Ferramenta[];
}

/** QR2: lista explícita das ferramentas de escrita. */
const WRITE_TOOLS = ["add_measurement"];

describe("initialize", () => {
  it("devolve as instructions em português", async () => {
    const r = await rpc(app, key, "initialize", INIT_PARAMS);
    expect(r.status).toBe(200);
    const instr: string = r.body.result.instructions;
    expect(instr).toContain("número");
    expect(instr).toMatch(/diagnostiqu/i);
    expect(instr).toMatch(/arquivo/i);
    expect(instr).toMatch(/data e hora/i);
    expect(r.body.result.serverInfo.name).toBe("health-hub");
  });
});

describe("tools/list", () => {
  it("expõe list_metrics (leitura) e add_measurement (escrita) com anotações", async () => {
    const t = await ferramentas();
    const lm = t.find((x) => x.name === "list_metrics");
    const am = t.find((x) => x.name === "add_measurement");
    expect(lm?.annotations).toMatchObject({ readOnlyHint: true, openWorldHint: false });
    expect(am?.annotations).toMatchObject({
      readOnlyHint: false,
      destructiveHint: true,
      idempotentHint: false,
      openWorldHint: false,
    });
    expect(lm?.title).toBe("Métricas disponíveis");
    expect(am?.title).toBe("Registar medição");
  });

  it("QR2: escritas nunca são readOnly e o resto é sempre readOnly", async () => {
    const t = await ferramentas();
    expect(t.length).toBeGreaterThan(0);
    for (const f of t) {
      expect(f.annotations, `${f.name} sem anotações`).toBeDefined();
      expect(f.annotations?.openWorldHint, `${f.name} openWorldHint`).toBe(false);
      if (WRITE_TOOLS.includes(f.name)) {
        expect(f.annotations?.readOnlyHint, `${f.name} é escrita`).not.toBe(true);
        expect(f.annotations?.destructiveHint, `${f.name} é escrita`).toBe(true);
      } else {
        expect(f.annotations?.readOnlyHint, `${f.name} não está em WRITE_TOOLS`).toBe(true);
      }
    }
    for (const nome of WRITE_TOOLS) expect(t.map((x) => x.name)).toContain(nome);
  });

  it("todas as ferramentas têm esquema de entrada com type object na raiz", async () => {
    for (const f of await ferramentas()) {
      expect((f.inputSchema as { type?: string }).type, f.name).toBe("object");
    }
  });

  it("contrato: snapshot de tools/list (nomes, títulos, anotações, esquemas)", async () => {
    const t = await ferramentas();
    const ordenadas = [...t].sort((a, b) => a.name.localeCompare(b.name));
    expect(ordenadas).toMatchSnapshot();
  });
});

describe("tools/call", () => {
  it("list_metrics devolve o catálogo com source_rule e disponibilidade", async () => {
    const r = await rpc(app, key, "tools/call", { name: "list_metrics", arguments: {} });
    expect(r.status).toBe(200);
    expect(r.body.result.isError).toBeFalsy();
    const metrics = r.body.result.structuredContent.metrics as Array<Record<string, unknown>>;
    expect(metrics.length).toBe(20);
    const hrv = metrics.find((m) => m["key"] === "hrv");
    expect(hrv).toMatchObject({
      key: "hrv",
      unit: "ms",
      kind: "physical",
      source_rule: "average",
      available_from: null,
      available_to: null,
      today_card: true,
    });
    const rec = metrics.find((m) => m["key"] === "whoop_recovery");
    expect(rec).toMatchObject({ kind: "brand_score", source_rule: "whoop" });
    expect(JSON.parse(r.body.result.content[0].text)).toEqual(r.body.result.structuredContent);
  });

  it("list_metrics usa a fonte configurada e o intervalo de dias existente", async () => {
    await h.db.query(
      `insert into factos.metric_source_config (metric, source) values ('hrv', 'oura')`,
    );
    for (const dia of ["2026-12-01", "2026-12-10"]) {
      await h.db.query(
        `insert into factos.daily_metric (day, metric, value, unit, source_used, source_values, origin)
         values ($1, 'hrv', 50, 'ms', 'oura', '{}'::jsonb, 'oura')`,
        [dia],
      );
    }
    const r = await rpc(app, key, "tools/call", { name: "list_metrics", arguments: {} });
    const hrv = (r.body.result.structuredContent.metrics as Array<Record<string, unknown>>).find(
      (m) => m["key"] === "hrv",
    );
    expect(hrv).toMatchObject({
      source_rule: "oura",
      available_from: "2026-12-01",
      available_to: "2026-12-10",
    });
  });

  it("add_measurement grava e devolve o que ficou gravado", async () => {
    const r = await rpc(app, key, "tools/call", {
      name: "add_measurement",
      arguments: {
        type: "blood_pressure",
        values: { systolic_mmhg: 140, diastolic_mmhg: 80 },
        measured_at: "2026-12-14T09:30:00+00:00",
        note: "em repouso",
      },
    });
    expect(r.status).toBe(200);
    expect(r.body.result.isError).toBeFalsy();
    const sc = r.body.result.structuredContent;
    expect(sc).toMatchObject({
      type: "blood_pressure",
      values: { systolic_mmhg: 140, diastolic_mmhg: 80 },
      measured_at: "2026-12-14T09:30:00.000Z",
      note: "em repouso",
      origin: "voz",
    });
    const linhas = await h.db.query(`select type, values from factos.measurement where id = $1`, [
      sc.id,
    ]);
    expect(linhas.rowCount).toBe(1);
    const audit = await h.db.query(
      `select channel from sistema.audit_log where action = 'record_measurement' and entity_id = $1`,
      [sc.id],
    );
    expect(audit.rows[0]).toMatchObject({ channel: "mcp" });
  });

  it("valores inválidos devolvem isError em português e não gravam", async () => {
    const antes = await h.db.query(`select count(*)::int as n from factos.measurement`);
    const r = await rpc(app, key, "tools/call", {
      name: "add_measurement",
      arguments: { type: "blood_pressure", values: { systolic_mmhg: 20, diastolic_mmhg: 80 } },
    });
    expect(r.status).toBe(200);
    expect(r.body.result.isError).toBe(true);
    expect(r.body.result.content[0].text).toMatch(/^Dados inválidos/);
    const depois = await h.db.query(`select count(*)::int as n from factos.measurement`);
    expect(depois.rows[0]).toEqual(antes.rows[0]);
  });

  it("duplicado vira isError com a mensagem do DomainError", async () => {
    const args = {
      name: "add_measurement",
      arguments: {
        type: "weight",
        values: { kg: 80 },
        measured_at: "2026-12-14T08:00:00+00:00",
      },
    };
    const a = await rpc(app, key, "tools/call", args);
    expect(a.body.result.isError).toBeFalsy();
    const b = await rpc(app, key, "tools/call", args);
    expect(b.body.result.isError).toBe(true);
    expect(b.body.result.content[0].text).toMatch(/Já existe uma medição igual/);
  });
});
