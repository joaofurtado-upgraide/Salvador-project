import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { saveDailyInsight } from "../../src/domain/insights.js";
import { addDays } from "../../src/domain/time.js";
import { generate } from "../../src/seed/generate.js";
import { loadSeed } from "../../src/seed/load.js";
import { createMigratedDatabase, withClient, type TestDatabase } from "../helpers/db.js";
import { ctx, openAppDb } from "../helpers/domain.js";
import { ANCORA, criarCliente, media, type Cliente } from "../helpers/read-tools.js";

const data = generate({ seed: "teste-leitura", anchorDate: ANCORA });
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

const valoresDe = (metric: string, de: string, ate: string) =>
  data.metrics.filter((m) => m.metric === metric && m.day >= de && m.day <= ate);

describe("get_metrics", () => {
  it("HRV do dia âncora é cerca de 58, com unidade, data e origem", async () => {
    const r = await cliente.chamar("get_metrics", {
      metrics: ["hrv"],
      from: ANCORA,
      to: ANCORA,
    });
    expect(r.body.result.isError).toBeFalsy();
    const m = r.body.result.structuredContent.metrics[0];
    expect(m).toMatchObject({ key: "hrv", unit: "ms", kind: "physical", granularity: "day" });
    const ponto = m.series[0];
    expect(ponto.period_start).toBe(ANCORA);
    expect(ponto.value).toBeGreaterThan(56);
    expect(ponto.value).toBeLessThan(60);
    expect(ponto.source_used).toMatch(/^(whoop|oura|average)$/);
    expect(ponto.days_with_data).toBe(1);
    expect(m.missing_days).toBe(0);
  });

  it("sono_duracao: esta semana vs mês passado, médias do gerador", async () => {
    const semana = await cliente.chamar("get_metrics", {
      metrics: ["sono_duracao"],
      from: "2026-12-08",
      to: ANCORA,
      granularity: "day",
    });
    const mes = await cliente.chamar("get_metrics", {
      metrics: ["sono_duracao"],
      from: "2026-11-01",
      to: "2026-11-30",
    });
    const s = semana.body.result.structuredContent.metrics[0];
    const m = mes.body.result.structuredContent.metrics[0];
    const esperadoS = media(valoresDe("sono_duracao", "2026-12-08", ANCORA).map((x) => x.value));
    const esperadoM = media(
      valoresDe("sono_duracao", "2026-11-01", "2026-11-30").map((x) => x.value),
    );
    expect(s.period_avg).toBeCloseTo(esperadoS, 1);
    expect(m.period_avg).toBeCloseTo(esperadoM, 1);
    // 30 dias antes de 2026-12-08
    const antes = valoresDe("sono_duracao", addDays("2026-12-08", -30), "2026-12-07");
    expect(s.prev_30d_avg).toBeCloseTo(media(antes.map((x) => x.value)), 1);
    expect(s.series).toHaveLength(7);
  });

  it("auto: até 62 dias dia, até 366 semana; semanas são médias SQL dos dias", async () => {
    const r = await cliente.chamar("get_metrics", {
      metrics: ["hrv"],
      from: "2026-09-14",
      to: ANCORA,
    });
    const m = r.body.result.structuredContent.metrics[0];
    expect(m.granularity).toBe("week");
    const ponto = m.series[3];
    const fim = addDays(ponto.period_start, 6);
    const de = ponto.period_start < "2026-09-14" ? "2026-09-14" : ponto.period_start;
    const dias = valoresDe("hrv", de, fim);
    expect(ponto.days_with_data).toBe(dias.length);
    expect(ponto.value).toBeCloseTo(media(dias.map((x) => x.value)), 1);
    const dia = await cliente.chamar("get_metrics", {
      metrics: ["hrv"],
      from: "2026-10-14",
      to: ANCORA,
    });
    expect(dia.body.result.structuredContent.metrics[0].granularity).toBe("day");
  });

  it("missing_days e divergent_days contam a partir dos dados", async () => {
    const de = "2026-10-01";
    const r = await cliente.chamar("get_metrics", {
      metrics: ["hrv", "whoop_recovery"],
      from: de,
      to: ANCORA,
    });
    const [hrv, rec] = r.body.result.structuredContent.metrics;
    const dias = valoresDe("hrv", de, ANCORA);
    expect(hrv.missing_days).toBe(75 - dias.length);
    expect(hrv.divergent_days).toBe(dias.filter((x) => x.divergent).length);
    expect(rec.divergent_days).toBeNull();
  });

  it("scores de marca: série só da marca dona, sem média entre marcas", async () => {
    const r = await cliente.chamar("get_metrics", {
      metrics: ["whoop_recovery", "oura_readiness"],
      from: "2026-12-01",
      to: ANCORA,
      granularity: "day",
    });
    const [rec, rd] = r.body.result.structuredContent.metrics;
    for (const p of rec.series) {
      expect(p.oura).toBeNull();
      expect(p.whoop).toBe(p.value);
      expect(p.source_used).toBe("whoop");
    }
    for (const p of rd.series) {
      expect(p.whoop).toBeNull();
      expect(p.oura).toBe(p.value);
      expect(p.source_used).toBe("oura");
    }
    const esperado = valoresDe("whoop_recovery", ANCORA, ANCORA)[0]?.value;
    expect(rec.series.at(-1).value).toBe(esperado);
  });

  it("events inclui a mudança do magnésio com summary_pt", async () => {
    const r = await cliente.chamar("get_metrics", {
      metrics: ["hrv"],
      from: addDays(ANCORA, -10),
      to: ANCORA,
    });
    const ev = r.body.result.structuredContent.events as Array<Record<string, string>>;
    const mg = ev.find((e) => /Magnésio/.test(e["supplement"] ?? ""));
    expect(mg).toMatchObject({
      effective_date: addDays(ANCORA, -3),
      change_type: "time",
      summary_pt: "Magnésio: noite → almoço",
    });
  });

  it("entrada inválida devolve isError em português", async () => {
    const casos: Array<Record<string, unknown>> = [
      { metrics: [], from: ANCORA, to: ANCORA },
      { metrics: ["hrv"], from: ANCORA, to: "2026-12-01" },
      { metrics: ["nao_existe"], from: ANCORA, to: ANCORA },
      { metrics: ["hrv"], from: "2020-01-01", to: ANCORA },
      { metrics: ["hrv"], from: "ontem", to: ANCORA },
      { metrics: ["hrv", "hrv", "hrv", "hrv", "hrv", "hrv", "hrv"], from: ANCORA, to: ANCORA },
    ];
    for (const args of casos) {
      const r = await cliente.chamar("get_metrics", args);
      expect(r.body.result.isError, JSON.stringify(args)).toBe(true);
      expect(r.body.result.content[0].text).toMatch(/^Dados inválidos/);
    }
  });

  it("corta a série ao limite de pontos (800) e a resposta fica abaixo de 100 000 caracteres", async () => {
    const r = await cliente.chamar("get_metrics", {
      metrics: ["hrv", "fc_repouso", "sono_duracao", "sono_profundo", "sono_rem", "passos"],
      from: "2026-01-01",
      to: ANCORA,
      granularity: "day",
    });
    const sc = r.body.result.structuredContent;
    const total = sc.metrics.reduce(
      (a: number, m: { series: unknown[] }) => a + m.series.length,
      0,
    );
    expect(total).toBeLessThanOrEqual(800);
    expect(JSON.stringify(sc).length).toBeLessThan(100_000);
    expect(r.body.result.content[0].text.length).toBeLessThan(100_000);
  });
});

describe("get_daily_insight", () => {
  it("none, pending e ready", async () => {
    const none = await cliente.chamar("get_daily_insight", {});
    expect(none.body.result.structuredContent).toMatchObject({
      status: "none",
      source: "derivados",
    });

    const ontem = addDays(ANCORA, -1);
    await saveDailyInsight(h.db, ctx, {
      day: ontem,
      sentence: "Frase de ontem.",
      model: "modelo-teste",
      per_metric: { hrv: "estável" },
    });
    const pending = await cliente.chamar("get_daily_insight", {});
    expect(pending.body.result.structuredContent).toMatchObject({
      status: "pending",
      day: ontem,
      sentence: "Frase de ontem.",
      model: "modelo-teste",
      source: "derivados",
    });

    await saveDailyInsight(h.db, ctx, { day: ANCORA, sentence: "Primeira.", model: "m" });
    await saveDailyInsight(
      h.db,
      { ...ctx, now: new Date("2026-12-14T11:00:00Z") },
      {
        day: ANCORA,
        sentence: "Segunda, a mais recente.",
        model: "m",
        per_metric: { hrv: "baixou" },
      },
    );
    const ready = await cliente.chamar("get_daily_insight", {});
    const sc = ready.body.result.structuredContent;
    expect(sc).toMatchObject({
      status: "ready",
      day: ANCORA,
      sentence: "Segunda, a mais recente.",
      per_metric: { hrv: "baixou" },
      source: "derivados",
    });
    expect(sc.generated_at).toMatch(/Z$/);

    const outra = await cliente.chamar("get_daily_insight", { date: ontem });
    expect(outra.body.result.structuredContent).toMatchObject({ status: "ready", day: ontem });
  });

  it("data inválida", async () => {
    const r = await cliente.chamar("get_daily_insight", { date: "amanhã" });
    expect(r.body.result.isError).toBe(true);
    expect(r.body.result.content[0].text).toMatch(/^Dados inválidos/);
  });
});

describe("get_measurements", () => {
  it("devolve as medições do período por ordem, com médias e contagem", async () => {
    const r = await cliente.chamar("get_measurements", {
      type: "blood_pressure",
      from: "2026-11-01",
      to: ANCORA,
    });
    expect(r.body.result.isError).toBeFalsy();
    const sc = r.body.result.structuredContent;
    const esperadas = data.measurements.filter(
      (m) =>
        m.type === "blood_pressure" &&
        m.measured_at.slice(0, 10) >= "2026-11-01" &&
        m.measured_at.slice(0, 10) <= ANCORA,
    );
    expect(sc.count).toBe(esperadas.length);
    expect(esperadas.length).toBeGreaterThan(0);
    expect(sc.measurements).toHaveLength(esperadas.length);
    const ts = sc.measurements.map((m: { measured_at: string }) => m.measured_at);
    expect([...ts].sort()).toEqual(ts);
    expect(sc.period_avg["systolic_mmhg"]).toBeCloseTo(
      media(esperadas.map((m) => m.values["systolic_mmhg"] as number)),
      1,
    );
    expect(sc.period_avg["diastolic_mmhg"]).toBeDefined();
    expect(sc.measurements[0]).toMatchObject({ origin: expect.any(String) });
    expect(sc.truncated).toBe(false);
  });

  it("omissão: últimos 30 dias; ignora substituídas", async () => {
    const r = await cliente.chamar("get_measurements", { type: "weight" });
    const sc = r.body.result.structuredContent;
    const esperadas = data.measurements.filter(
      (m) => m.type === "weight" && m.measured_at.slice(0, 10) >= addDays(ANCORA, -29),
    );
    expect(sc.count).toBe(esperadas.length);
    expect(sc.measurements.length).toBeGreaterThan(0);

    // Uma medição substituída deixa de contar.
    const alvo = sc.measurements[0].id as string;
    const outra = sc.measurements[1].id as string;
    await withClient(tdb.ownerUrl, (c) =>
      c.query("update factos.measurement set superseded_by = $2 where id = $1", [alvo, outra]),
    );
    const depois = await cliente.chamar("get_measurements", { type: "weight" });
    const sc2 = depois.body.result.structuredContent;
    expect(sc2.count).toBe(esperadas.length - 1);
    expect(sc2.measurements.map((m: { id: string }) => m.id)).not.toContain(alvo);
  });

  it("tipo inválido", async () => {
    const r = await cliente.chamar("get_measurements", { type: "colesterol" });
    expect(r.body.result.isError).toBe(true);
    expect(r.body.result.content[0].text).toMatch(/^Dados inválidos/);
  });
});
