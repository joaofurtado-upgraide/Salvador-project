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
const WRITE_TOOLS = [
  "add_measurement",
  "add_supplement",
  "update_supplement",
  "stop_supplement",
  "set_block_time",
  "set_metric_source",
  "set_today_metrics",
  "log_intake",
  "add_note",
  "update_profile",
  "upsert_doctor",
  "build_dossier",
  "upload_document",
  "confirm_document",
  "reject_document",
];

describe("initialize", () => {
  it("devolve as instructions em português", async () => {
    const r = await rpc(app, key, "initialize", INIT_PARAMS);
    expect(r.status).toBe(200);
    const instr: string = r.body.result.instructions;
    expect(instr).toContain("número");
    expect(instr).toMatch(/diagnostiqu/i);
    expect(instr).toMatch(/arquivo/i);
    expect(instr).toMatch(/data e hora/i);
    expect(instr).toContain("Permitir");
    expect(instr).toContain("ficou gravado");
    expect(r.body.result.serverInfo.name).toBe("health-hub");
  });
});

describe("tools/list", () => {
  it("expõe list_metrics (leitura) e add_measurement (escrita) com anotações", async () => {
    const t = await ferramentas();
    const lm = t.find((x) => x.name === "list_metrics");
    const am = t.find((x) => x.name === "add_measurement");
    expect(lm?.annotations).toMatchObject({
      readOnlyHint: true,
      destructiveHint: false,
      openWorldHint: false,
    });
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
        // ADR 0009 (1e): só o build_dossier (derivado regenerável) declara destructiveHint false.
        expect(f.annotations?.destructiveHint, `${f.name} é escrita`).toBe(
          f.name !== "build_dossier",
        );
      } else {
        expect(f.annotations?.readOnlyHint, `${f.name} não está em WRITE_TOOLS`).toBe(true);
        // ADR 0009 (1c): leituras declaram destructiveHint false.
        expect(f.annotations?.destructiveHint, `${f.name} é leitura`).toBe(false);
      }
    }
    for (const nome of WRITE_TOOLS) expect(t.map((x) => x.name)).toContain(nome);
  });

  it("todas as ferramentas têm esquema de entrada com type object na raiz", async () => {
    for (const f of await ferramentas()) {
      expect((f.inputSchema as { type?: string }).type, f.name).toBe("object");
    }
  });

  it("as ferramentas de leitura da C1 existem e cada campo de entrada tem descrição", async () => {
    const t = await ferramentas();
    for (const nome of [
      "get_metrics",
      "get_daily_insight",
      "get_measurements",
      "get_labs",
      "get_supplements",
      "get_supplement_changes",
      "get_intakes",
      "get_profile",
      "get_status",
    ]) {
      const f = t.find((x) => x.name === nome);
      expect(f, nome).toBeDefined();
      expect(f?.annotations?.readOnlyHint).toBe(true);
      const props = (f?.inputSchema as { properties: Record<string, { description?: string }> })
        .properties;
      for (const [campo, def] of Object.entries(props)) {
        expect(def.description, `${nome}.${campo}`).toBeTruthy();
      }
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

  it("add_measurement: '14/8, pulso 58' em cmHg grava 140/80 e devolve a frase de confirmação", async () => {
    const r = await rpc(app, key, "tools/call", {
      name: "add_measurement",
      arguments: {
        type: "blood_pressure",
        values: { unit: "cmHg", systolic_mmhg: 14, diastolic_mmhg: 8, pulse_bpm: 58 },
        measured_at: "2026-12-14T09:12:00+00:00",
      },
    });
    expect(r.body.result.isError).toBeFalsy();
    const sc = r.body.result.structuredContent;
    expect(sc.values).toEqual({ systolic_mmhg: 140, diastolic_mmhg: 80, pulse_bpm: 58 });
    expect(sc.original).toEqual({ unit: "cmHg", systolic: 14, diastolic: 8 });
    expect(sc.confirmation_pt).toBe(
      "Tensão 140/80 mmHg (dito: 14/8 cmHg), pulso 58, registada a 14/12/2026 às 09:12 (origem: voz).",
    );
  });

  it("add_measurement: '14/18' em cmHg devolve isError com a razão em português", async () => {
    const r = await rpc(app, key, "tools/call", {
      name: "add_measurement",
      arguments: {
        type: "blood_pressure",
        values: { unit: "cmHg", systolic_mmhg: 14, diastolic_mmhg: 18 },
      },
    });
    expect(r.body.result.isError).toBe(true);
    expect(r.body.result.content[0].text).toContain("A diastólica não pode ser maior");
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

describe("suplementos por voz (tools/call)", () => {
  const chamar = (name: string, args: Record<string, unknown>) =>
    rpc(app, key, "tools/call", { name, arguments: args });

  it("add -> update -> stop: grava com origem voz, resumos em português e auditoria sem valores", async () => {
    const a = await chamar("add_supplement", {
      name: "Magnésio (bisglicinato)",
      dose: "300 mg",
      block: "noite",
      started_on: "2026-01-01",
    });
    expect(a.body.result.isError).toBeFalsy();
    const id = a.body.result.structuredContent.id as string;

    const u = await chamar("update_supplement", {
      id,
      block: "almoco",
      effective_from: "2030-01-01",
    });
    expect(u.body.result.isError).toBeFalsy();
    expect(u.body.result.structuredContent).toMatchObject({
      changed: true,
      summary_pt: "Magnésio: noite → almoço, a partir de 01/01/2030",
      version: { block: "almoco", valid_from: "2030-01-01" },
    });
    const origens = await h.db.query<{ origin: string }>(
      "select distinct origin from factos.supplement_change where supplement_id = $1",
      [id],
    );
    expect(origens.rows).toEqual([{ origin: "voz" }]);

    const s = await chamar("stop_supplement", { id, stopped_on: "2030-02-01" });
    expect(s.body.result.structuredContent).toMatchObject({
      stopped_on: "2030-02-01",
      already_stopped: false,
    });
    const audit = await h.db.query(
      "select fields from sistema.audit_log where entity = 'supplement' and entity_id = $1",
      [id],
    );
    expect(audit.rowCount).toBe(3);
    expect(JSON.stringify(audit.rows)).not.toContain("300");
  });

  it("devolve erro em português para suplemento inexistente e nome duplicado", async () => {
    const r = await chamar("update_supplement", {
      id: "00000000-0000-4000-8000-000000000000",
      dose: "1 g",
    });
    expect(r.body.result.isError).toBe(true);
    expect(r.body.result.content[0].text).toMatch(/suplemento/);
    await chamar("add_supplement", { name: "Cálcio mcp", dose: "1", block: "manha" });
    const d = await chamar("add_supplement", { name: "calcio MCP", dose: "1", block: "manha" });
    expect(d.body.result.isError).toBe(true);
  });

  it("set_block_time muda a hora do bloco", async () => {
    const r = await chamar("set_block_time", { block: "manha", time: "08:30" });
    expect(r.body.result.structuredContent).toMatchObject({ block: "manha", time: "08:30" });
  });

  it("set_metric_source muda a fonte e rejeita scores de marca", async () => {
    const r = await chamar("set_metric_source", { metric: "hrv", source: "whoop" });
    expect(r.body.result.structuredContent).toMatchObject({ metric: "hrv", source: "whoop" });
    const m = await rpc(app, key, "tools/call", { name: "list_metrics", arguments: {} });
    const hrv = (m.body.result.structuredContent.metrics as Array<Record<string, unknown>>).find(
      (x) => x["key"] === "hrv",
    );
    expect(hrv?.["source_rule"]).toBe("whoop");
    const e = await chamar("set_metric_source", { metric: "whoop_recovery", source: "oura" });
    expect(e.body.result.isError).toBe(true);
  });

  it("as instructions pedem a frase de confirmação antes de alterar suplementos", async () => {
    const r = await rpc(app, key, "initialize", INIT_PARAMS);
    expect(r.body.result.instructions).toContain("a partir de <data>");
  });
});
