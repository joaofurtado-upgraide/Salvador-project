// Respostas JSON-RPC são inspecionadas de forma dinâmica: `any` é aceitável só neste ficheiro de teste.
/* eslint-disable @typescript-eslint/no-explicit-any */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Ajv, addFormats } from "@modelcontextprotocol/server/validators/ajv";
import { z } from "zod";
import { saveDailyInsight } from "../../src/domain/insights.js";
import { setTodayMetricsInput } from "../../src/domain/today.js";
import { addDays } from "../../src/domain/time.js";
import { generate } from "../../src/seed/generate.js";
import { loadSeed } from "../../src/seed/load.js";
import { createMigratedDatabase, withClient, type TestDatabase } from "../helpers/db.js";
import { ctx, openAppDb } from "../helpers/domain.js";
import { ANCORA, criarCliente, media, type Cliente } from "../helpers/read-tools.js";

const data = generate({ seed: "teste-hoje", anchorDate: ANCORA });
let tdb: TestDatabase;
let h: ReturnType<typeof openAppDb>;
let cliente: Cliente;

beforeAll(async () => {
  tdb = await createMigratedDatabase();
  h = openAppDb(tdb.appUrl);
  await loadSeed(h.db, data);
  cliente = criarCliente(h.db);
}, 120_000);
afterAll(async () => {
  await h.pool.end();
  await tdb.drop();
});

const sc = (r: { body: { result: { structuredContent: any } } }) => r.body.result.structuredContent;
const valor = (metric: string, dia: string) =>
  data.metrics.find((m) => m.metric === metric && m.day === dia);
const antes = (metric: string, dia: string) =>
  data.metrics
    .filter((m) => m.metric === metric && m.day >= addDays(dia, -30) && m.day < dia)
    .map((m) => m.value as number);

describe("get_today", () => {
  it("devolve 4 cartões por omissão, com valor, média dos 30 dias anteriores e variação", async () => {
    const s = sc(await cliente.chamar("get_today", {}));
    expect(s.day).toBe(ANCORA);
    expect(s.cards.map((c: any) => c.key)).toEqual([
      "whoop_recovery",
      "sono_duracao",
      "hrv",
      "fc_repouso",
    ]);
    expect(s.metrics_customized).toBe(false);
    for (const c of s.cards) {
      const esperado = valor(c.key, ANCORA)!;
      const media30 = media(antes(c.key, ANCORA));
      expect(c.value).toBeCloseTo(esperado.value as number, 1);
      expect(c.value_day).toBe(ANCORA);
      expect(c.unit).toBe(esperado.unit);
      expect(c.source).toBe(esperado.source_used);
      expect(c.avg_30d).toBeCloseTo(media30, 1);
      expect(c.variation_pct).toBeCloseTo(
        (100 * ((esperado.value as number) - media30)) / media30,
        0,
      );
      expect(c.name).toBeTruthy();
    }
    expect(s.cards[0].source).toBe("whoop");
  });

  it("sem dados de hoje mas com os de ontem: mostra o de ontem com value_day e média relativa a ele", async () => {
    await withClient(tdb.ownerUrl, (c) =>
      c.query("delete from factos.daily_metric where day = $1 and metric = 'hrv'", [ANCORA]),
    );
    const ontem = addDays(ANCORA, -1);
    const s = sc(await cliente.chamar("get_today", {}));
    const c = s.cards.find((x: any) => x.key === "hrv");
    const v = valor("hrv", ontem)!.value as number;
    const m = media(antes("hrv", ontem));
    expect(c.value_day).toBe(ontem);
    expect(c.value).toBeCloseTo(v, 1);
    expect(c.avg_30d).toBeCloseTo(m, 1);
    expect(c.variation_pct).toBeCloseTo((100 * (v - m)) / m, 0);
    const outro = s.cards.find((x: any) => x.key === "fc_repouso");
    expect(outro.value_day).toBe(ANCORA);
  });

  it("desvio da temperatura: variation_pct nulo e delta absoluto face à média", async () => {
    await withClient(tdb.ownerUrl, (c) =>
      c.query("insert into sistema.preference (key, value) values ('today_metrics', $1::jsonb)", [
        JSON.stringify(["temperatura_desvio", "hrv", "fc_repouso", "sono_duracao"]),
      ]),
    );
    try {
      const s = sc(await cliente.chamar("get_today", {}));
      const t = s.cards.find((c: any) => c.key === "temperatura_desvio");
      const esperado = valor("temperatura_desvio", ANCORA)!.value as number;
      expect(t.variation_pct).toBeNull();
      expect(t.delta).toBeCloseTo(esperado - media(antes("temperatura_desvio", ANCORA)), 1);
      const hrv = s.cards.find((c: any) => c.key === "hrv");
      expect(hrv.variation_pct).not.toBeNull();
      expect(hrv.delta).toBeCloseTo(hrv.value - hrv.avg_30d, 1);
    } finally {
      await withClient(tdb.ownerUrl, (c) =>
        c.query("delete from sistema.preference where key = 'today_metrics'"),
      );
    }
  });

  it("sem dados nesse dia: valor e variação nulos", async () => {
    const s = sc(await cliente.chamar("get_today", { date: "2020-01-01" }));
    expect(s.cards).toHaveLength(4);
    for (const c of s.cards) {
      expect(c).toMatchObject({
        value: null,
        value_day: null,
        avg_30d: null,
        variation_pct: null,
        source: null,
      });
    }
    expect(s.insight.status).toBe("none");
  });

  it("frase do dia: pending sem frase do dia, ready depois de guardada", async () => {
    const pend = sc(await cliente.chamar("get_today", {}));
    expect(["pending", "none"]).toContain(pend.insight.status);
    await saveDailyInsight(h.db, ctx, {
      day: ANCORA,
      sentence: "Dormiste bem.",
      model: "teste",
    });
    const s = sc(await cliente.chamar("get_today", {}));
    expect(s.insight).toMatchObject({
      status: "ready",
      sentence: "Dormiste bem.",
      source: "derivados",
    });
  });
});

describe("set_today_metrics", () => {
  it("grava a escolha, get_today passa a usá-la e repetir devolve changed: false", async () => {
    const metrics = ["spo2", "hrv", "passos", "whoop_strain"];
    const r1 = sc(await cliente.chamar("set_today_metrics", { metrics }));
    expect(r1.changed).toBe(true);
    expect(r1.metrics).toEqual(metrics);
    const hoje = sc(await cliente.chamar("get_today", {}));
    expect(hoje.cards.map((c: any) => c.key)).toEqual(metrics);
    expect(hoje.metrics_customized).toBe(true);
    const r2 = sc(await cliente.chamar("set_today_metrics", { metrics }));
    expect(r2.changed).toBe(false);
    const r3 = sc(await cliente.chamar("set_today_metrics", { metrics: [...metrics].reverse() }));
    expect(r3.changed).toBe(true);
    const log = await h.db.query<{ n: string }>(
      "select count(*)::text as n from sistema.audit_log where action = 'set_today_metrics'",
    );
    expect(Number(log.rows[0]!.n)).toBe(3);
  });

  it("rejeita repetidas, número errado e chaves desconhecidas", async () => {
    for (const metrics of [
      ["hrv", "hrv", "spo2", "passos"],
      ["hrv", "spo2", "passos"],
      ["hrv", "spo2", "passos", "xpto"],
      ["hrv", "spo2", "passos", "fc_repouso", "sono_duracao"],
    ]) {
      const r = await cliente.chamar("set_today_metrics", { metrics });
      expect(r.body.result.isError, metrics.join()).toBe(true);
    }
  });

  it("o esquema anunciado (JSON Schema) concorda com o zod nos casos estruturais", () => {
    const ajv = new Ajv({ strict: false });
    addFormats(ajv);
    const j: Record<string, unknown> = {
      ...z.toJSONSchema(setTodayMetricsInput, { io: "input", target: "draft-2020-12" }),
    };
    delete j["$schema"];
    const validate = ajv.compile(j);
    for (const caso of [
      { metrics: ["hrv", "spo2", "passos", "fc_repouso"] },
      { metrics: ["hrv", "spo2", "passos"] },
      { metrics: ["hrv", "spo2", "passos", "xpto"] },
      { metrics: ["hrv", "spo2", "passos", "fc_repouso"], extra: 1 },
      {},
    ]) {
      expect(validate(caso), JSON.stringify(caso)).toBe(
        setTodayMetricsInput.safeParse(caso).success,
      );
    }
  });
});

describe("get_labs: ref_status", () => {
  it("low/normal/high face à referência do laboratório e unknown sem referência numérica", async () => {
    const s = sc(await cliente.chamar("get_labs", { view: "history" }));
    expect(s.labs.length).toBeGreaterThan(0);
    for (const l of s.labs) {
      expect(["low", "normal", "high", "unknown"]).toContain(l.ref_status);
      if (l.out_of_range) expect(l.ref_status).toBe(l.out_of_range);
    }
    const ldl = s.labs.find((l: any) => l.marker === "colesterol_ldl");
    expect(ldl.ref_status).toBe("high");
    const crp = s.labs.find((l: any) => l.marker === "hs_crp");
    expect(crp.ref_status).toBe("normal");
  });
});

describe("get_intakes: ecrã Suplementos", () => {
  it("a semana traz, por dia, os blocos com a hora e os suplementos com estado", async () => {
    const s = sc(await cliente.chamar("get_intakes", { from: addDays(ANCORA, -6), to: ANCORA }));
    expect(s.days).toHaveLength(7);
    for (const d of s.days) {
      for (const b of d.blocks) {
        expect(b.time).toMatch(/^\d\d:\d\d$/);
        expect(b.supplements.length).toBeGreaterThan(0);
      }
    }
  });
});
