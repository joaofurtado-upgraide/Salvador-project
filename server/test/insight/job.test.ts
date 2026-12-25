import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { InsightDeps } from "../../src/domain/insight/generate.js";
import { runJobs } from "../../src/jobs.js";
import { FakeLlmClient } from "../../src/llm/fake.js";
import { generate } from "../../src/seed/generate.js";
import { loadSeed } from "../../src/seed/load.js";
import { createMigratedDatabase, type TestDatabase } from "../helpers/db.js";
import { openAppDb } from "../helpers/domain.js";

const data = generate({ seed: "teste-job-frase", anchorDate: "2026-12-14" });
let tdb: TestDatabase;
let h: ReturnType<typeof openAppDb>;

beforeAll(async () => {
  tdb = await createMigratedDatabase();
  h = openAppDb(tdb.appUrl);
  await loadSeed(h.db, data);
}, 120_000);
afterAll(async () => {
  await h.pool.end();
  await tdb.drop();
});

const BOA = {
  sentence: "A HRV média de 30 dias foi de 62 ms e desceu desde a mudança do magnésio.",
  per_metric: [{ metric: "hrv", sentence: "A HRV de hoje ficou abaixo da média." }],
};
const MA = { sentence: "Recomendo dormir mais.", per_metric: [] };
const insight = (llm: FakeLlmClient): { reader: null; insight: InsightDeps } => ({
  reader: null,
  insight: { db: h.db, llm, model: "claude-opus-5-5", price: { input: 4, output: 20 } },
});

async function runs(job: string, day: string) {
  const r = await h.db.query<{ status: string; error_code: string | null }>(
    "select status, error_code from sistema.job_run where job = $1 and day = $2 order by created_at",
    [job, day],
  );
  return r.rows;
}
const insights = async (day: string) =>
  (await h.db.query("select 1 from derivados.daily_insight where day = $1", [day])).rowCount;

describe("job daily_insight", () => {
  it("com dados completos gera à primeira janela, regista ok e não repete", async () => {
    const llm = new FakeLlmClient(BOA);
    const t = new Date("2026-12-14T06:30:00Z");
    const r = await runJobs(h.db, t, insight(llm));
    expect(r).toContainEqual({ job: "daily_insight", result: "ok" });
    expect(await insights("2026-12-14")).toBe(1);
    expect(await runs("daily_insight", "2026-12-14")).toEqual([{ status: "ok", error_code: null }]);
    const r2 = await runJobs(h.db, new Date("2026-12-14T06:45:00Z"), insight(llm));
    expect(r2).toContainEqual({ job: "daily_insight", result: "already_done" });
    expect(llm.requests).toHaveLength(1);
    expect(await insights("2026-12-14")).toBe(1);
  });

  it("a espera pelos dados da noite não deixa 'ok'; às 11:00 gera com o que houver", async () => {
    const llm = new FakeLlmClient(BOA);
    // 2026-12-15: o gerador não tem dados desse dia
    const r1 = await runJobs(h.db, new Date("2026-12-15T07:00:00Z"), insight(llm));
    expect(r1).toContainEqual({ job: "daily_insight", result: "waiting" });
    const r2 = await runJobs(h.db, new Date("2026-12-15T10:45:00Z"), insight(llm));
    expect(r2).toContainEqual({ job: "daily_insight", result: "waiting" });
    expect(llm.requests).toHaveLength(0);
    expect(await runs("daily_insight", "2026-12-15")).toEqual([]);
    const r3 = await runJobs(h.db, new Date("2026-12-15T11:00:00Z"), insight(llm));
    expect(r3).toContainEqual({ job: "daily_insight", result: "ok" });
    expect(await insights("2026-12-15")).toBe(1);
    expect(await runs("daily_insight", "2026-12-15")).toEqual([{ status: "ok", error_code: null }]);
  });

  it("guarda recusada duas vezes: não grava, regista error insight_guard e relança", async () => {
    const llm = new FakeLlmClient(MA);
    const t = new Date("2026-12-16T11:00:00Z");
    await expect(runJobs(h.db, t, insight(llm))).rejects.toMatchObject({ code: "insight_guard" });
    expect(await insights("2026-12-16")).toBe(0);
    expect(await runs("daily_insight", "2026-12-16")).toEqual([
      { status: "error", error_code: "insight_guard" },
    ]);
    // o limite de erros por dia (custo): depois de 3, deixa de tentar, mas não na janela das 11:00
    const cedo = new Date("2026-12-16T10:45:00Z");
    await h.db.query(
      `insert into sistema.job_run (job, day, status, error_code, finished_at, duration_ms)
       select 'daily_insight', '2026-12-16', 'error', 'insight_guard', now(), 1 from generate_series(1, 2)`,
    );
    const pedidos = llm.requests.length;
    const r = await runJobs(h.db, cedo, insight(llm));
    expect(r).toContainEqual({ job: "daily_insight", result: "skipped" });
    expect(llm.requests).toHaveLength(pedidos);
    const fim = new Date("2026-12-16T11:00:00Z");
    await expect(runJobs(h.db, fim, insight(llm))).rejects.toMatchObject({ code: "insight_guard" });
    expect(llm.requests.length).toBe(pedidos + 2);
    // os erros guardam tokens e custo (só números)
    const d = await h.db.query<{ details: Record<string, number> }>(
      "select details from sistema.job_run where job = 'daily_insight' and day = '2026-12-16' and status = 'error' limit 1",
    );
    expect(d.rows[0]?.details).toEqual({
      input_tokens: 2000,
      output_tokens: 1000,
      cost_usd: 0.028,
    });
  });

  it("sem chave da Anthropic: skipped/not_configured, uma só linha por dia", async () => {
    const t = new Date("2026-12-18T07:00:00Z");
    const r = await runJobs(h.db, t, { reader: null, insight: null });
    expect(r).toContainEqual({ job: "daily_insight", result: "skipped" });
    await runJobs(h.db, new Date("2026-12-18T07:15:00Z"), { reader: null, insight: null });
    await runJobs(h.db, new Date("2026-12-18T07:30:00Z")); // sem deps
    expect(await runs("daily_insight", "2026-12-18")).toEqual([
      { status: "skipped", error_code: "not_configured" },
    ]);
  });

  it("um erro da frase do dia não impede o read_documents na mesma janela", async () => {
    const llm = new FakeLlmClient(MA);
    await expect(
      runJobs(h.db, new Date("2026-12-19T11:00:00Z"), insight(llm)),
    ).rejects.toMatchObject({ code: "insight_guard" });
    expect(await runs("read_documents", "2026-12-19")).toEqual([
      { status: "skipped", error_code: "not_configured" },
    ]);
  });
});
