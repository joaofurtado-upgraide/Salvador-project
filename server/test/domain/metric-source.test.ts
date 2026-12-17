import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DomainError } from "../../src/domain/errors.js";
import { upsertDailyMetrics } from "../../src/domain/ingest-sync.js";
import { listMetricsOverview } from "../../src/domain/metrics-overview.js";
import { setMetricSource } from "../../src/domain/metric-source.js";
import { createMigratedDatabase, type TestDatabase } from "../helpers/db.js";
import { ctx, openAppDb } from "../helpers/domain.js";

let tdb: TestDatabase;
let h: ReturnType<typeof openAppDb>;
beforeAll(async () => {
  tdb = await createMigratedDatabase();
  h = openAppDb(tdb.appUrl);
});
afterAll(async () => {
  await h.pool.end();
  await tdb.drop();
});

async function rejeita(p: Promise<unknown>, code: string) {
  const e = await p.then(
    () => null,
    (x: unknown) => x,
  );
  expect(e).toBeInstanceOf(DomainError);
  expect((e as DomainError).code).toBe(code);
}

async function linha(day: string, metric: string) {
  const r = await h.db.query<{
    value: string;
    source_used: string;
    origin: string;
    divergent: boolean;
    raw_sync_ids: string[];
  }>(
    `select value::text, source_used, origin, divergent, raw_sync_ids::text[] as raw_sync_ids
       from factos.daily_metric where day = $1 and metric = $2`,
    [day, metric],
  );
  return r.rows[0];
}

describe("setMetricSource", () => {
  it("grava a fonte, recalcula os dias a partir dos valores guardados e preserva as ligações ao bruto", async () => {
    await upsertDailyMetrics(h.db, ctx, [
      {
        day: "2026-12-01",
        metric: "hrv",
        value: 50,
        unit: "ms",
        source_used: "average",
        source_values: { whoop: 40, oura: 60 },
        divergent: true,
        raw_sync_ids: [],
      },
      {
        day: "2026-12-02",
        metric: "hrv",
        value: 45,
        unit: "ms",
        source_used: "whoop",
        source_values: { whoop: 45, oura: null },
        divergent: false,
        raw_sync_ids: [],
      },
    ]);
    const r = await setMetricSource(h.db, ctx, { metric: "hrv", source: "oura" });
    expect(r).toMatchObject({ metric: "hrv", source: "oura", previous_source: "average" });
    expect(r.days_changed).toBe(1);
    expect(r.summary_pt).toContain("Variabilidade");
    expect(await linha("2026-12-01", "hrv")).toMatchObject({
      value: "60",
      source_used: "oura",
      origin: "oura",
      divergent: true,
    });
    // Só havia Whoop: continua Whoop, sem mudança.
    expect(await linha("2026-12-02", "hrv")).toMatchObject({ value: "45", source_used: "whoop" });
    const ov = await listMetricsOverview(h.db);
    expect(ov.find((m) => m.key === "hrv")?.source_rule).toBe("oura");

    const volta = await setMetricSource(h.db, ctx, { metric: "hrv", source: "average" });
    expect(volta.previous_source).toBe("oura");
    expect(await linha("2026-12-01", "hrv")).toMatchObject({ value: "50", source_used: "average" });
  });

  it("repetir a mesma fonte não muda nada", async () => {
    const r = await setMetricSource(h.db, ctx, { metric: "hrv", source: "average" });
    expect(r.days_changed).toBe(0);
  });

  it("audita só nomes de campos", async () => {
    const a = await h.db.query<{ fields: string[] }>(
      "select fields from sistema.audit_log where action = 'set_metric_source' and result = 'ok' limit 1",
    );
    expect(a.rows[0]?.fields).toEqual(["source", "daily_metric"]);
  });

  it("rejeita scores de marca, métricas de uma só marca e chaves desconhecidas", async () => {
    await rejeita(
      setMetricSource(h.db, ctx, { metric: "whoop_recovery", source: "whoop" }),
      "VALIDATION",
    );
    await rejeita(
      setMetricSource(h.db, ctx, { metric: "oura_readiness", source: "oura" }),
      "VALIDATION",
    );
    await rejeita(
      setMetricSource(h.db, ctx, { metric: "whoop_strain", source: "average" }),
      "VALIDATION",
    );
    await rejeita(
      setMetricSource(h.db, ctx, { metric: "temperatura_pele_whoop", source: "oura" }),
      "VALIDATION",
    );
    await rejeita(
      setMetricSource(h.db, ctx, { metric: "inventada", source: "whoop" }),
      "VALIDATION",
    );
    await rejeita(setMetricSource(h.db, ctx, { metric: "hrv", source: "fitbit" }), "VALIDATION");
    const c = await h.db.query(
      "select 1 from factos.metric_source_config where metric = 'whoop_recovery'",
    );
    expect(c.rows).toHaveLength(0);
  });
});
