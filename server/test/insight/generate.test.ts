import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { generateDailyInsight, type InsightDeps } from "../../src/domain/insight/generate.js";
import { collectInsightInputs } from "../../src/domain/insight/inputs.js";
import { PROMPT_VERSION } from "../../src/domain/insight/prompt.js";
import { getDailyInsight, listInsightCosts } from "../../src/domain/insights.js";
import { runJobs } from "../../src/jobs.js";
import { FakeLlmClient } from "../../src/llm/fake.js";
import { MODEL_PRICES, costUsd, priceFor } from "../../src/llm/pricing.js";
import { generate } from "../../src/seed/generate.js";
import { loadSeed } from "../../src/seed/load.js";
import { createMigratedDatabase, type TestDatabase } from "../helpers/db.js";
import { openAppDb } from "../helpers/domain.js";

const ANCORA = "2026-12-14";
const data = generate({ seed: "teste-frase", anchorDate: ANCORA });
const AGORA = new Date("2026-12-14T10:00:00.000Z");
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
  sentence: "A HRV média de 30 dias foi de 62 ms e desceu nos dias desde a mudança do magnésio.",
  per_metric: [
    { metric: "hrv", sentence: "A HRV de hoje ficou abaixo da média de 30 dias." },
    { metric: "nao_existe", sentence: "Esta chave não existe no catálogo." },
  ],
};
const MA = { sentence: "Deves dormir mais.", per_metric: [] };

function deps(llm: FakeLlmClient): InsightDeps {
  return {
    db: h.db,
    llm,
    model: "claude-opus-5-5",
    price: MODEL_PRICES["claude-opus-5-5"] ?? null,
  };
}

describe("entradas (SQL, 30 dias)", () => {
  it("inclui métricas com média, a mudança do magnésio e a adesão por suplemento", async () => {
    const i = await collectInsightInputs(h.db, ANCORA, AGORA);
    expect(i.complete).toBe(true);
    expect(i.missing).toEqual([]);
    expect(i.window).toEqual({ from: "2026-11-15", to: ANCORA });
    const hrv = i.metrics.find((m) => m.key === "hrv");
    expect(hrv).toMatchObject({ kind: "physical", unit: "ms" });
    const esperado = data.metrics
      .filter((m) => m.metric === "hrv" && m.day >= "2026-11-15" && m.day <= ANCORA)
      .map((m) => m.value as number);
    expect(hrv?.days_with_data).toBe(esperado.length);
    expect(hrv?.avg_30d).toBeCloseTo(esperado.reduce((a, b) => a + b, 0) / esperado.length, 1);
    // scores de marca separados, cada um com a sua métrica
    expect(i.metrics.find((m) => m.key === "whoop_recovery")?.kind).toBe("brand_score");
    expect(i.metrics.find((m) => m.key === "oura_readiness")?.kind).toBe("brand_score");
    const mg = i.supplement_changes.filter((c) => c.supplement.startsWith("Magnésio"));
    expect(mg.some((c) => c.field === "block" && c.effective_date === "2026-12-11")).toBe(true);
    expect(i.supplements.by_supplement.some((s) => s.name.startsWith("Magnésio"))).toBe(true);
  });
});

describe("generateDailyInsight", () => {
  it("gera, grava em derivados com modelo, prompt, entradas, tokens e custo, e é idempotente", async () => {
    const llm = new FakeLlmClient(BOA);
    const r = await generateDailyInsight(deps(llm), AGORA, { final: false });
    expect(r).toMatchObject({ status: "generated", cost_usd: 0.014, incomplete: false });
    // a mudança do magnésio chega ao LLM
    const req = llm.requests[0];
    expect(req?.instruction).toContain("Magnésio");
    expect(req?.instruction).toContain("almoço");
    expect(req?.model).toBe("claude-opus-5-5");
    expect(req?.effort).toBe("medium");
    expect(req?.timeoutMs).toBe(90_000);
    expect(req?.parts).toEqual([]);

    const linha = await h.db.query<{
      sentence: string;
      per_metric: Record<string, string>;
      model: string;
      prompt_version: string;
      usage: { input_tokens: number; output_tokens: number };
      cost_usd: string;
      inputs: { supplement_changes: Array<{ supplement: string }> };
      missing: string[];
    }>("select * from derivados.daily_insight where day = $1", [ANCORA]);
    expect(linha.rowCount).toBe(1);
    const l = linha.rows[0]!;
    expect(l.sentence).toBe(BOA.sentence);
    expect(l.per_metric).toEqual({ hrv: BOA.per_metric[0]!.sentence });
    expect(l.model).toBe("claude-opus-5-5");
    expect(l.prompt_version).toBe(PROMPT_VERSION);
    expect(l.usage).toEqual({ input_tokens: 1000, output_tokens: 500 });
    expect(Number(l.cost_usd)).toBe(0.014);
    expect(l.inputs.supplement_changes.some((c) => c.supplement.startsWith("Magnésio"))).toBe(true);
    expect(l.missing).toEqual([]);

    // segunda execução não gera
    const llm2 = new FakeLlmClient(BOA);
    expect(await generateDailyInsight(deps(llm2), AGORA, { final: false })).toEqual({
      status: "exists",
    });
    expect(llm2.requests).toHaveLength(0);
    expect((await h.db.query("select 1 from derivados.daily_insight")).rowCount).toBe(1);
  });

  it("get_daily_insight: hoje 'ready'; antes de existir, a anterior com 'pending' e a sua data", async () => {
    const hoje = await getDailyInsight(h.db, {}, AGORA);
    expect(hoje).toMatchObject({ status: "ready", day: ANCORA, source: "derivados" });
    const amanha = await getDailyInsight(h.db, {}, new Date("2026-12-15T08:00:00Z"));
    expect(amanha).toMatchObject({
      status: "pending",
      requested_day: "2026-12-15",
      day: ANCORA,
      sentence: BOA.sentence,
    });
  });

  it("QR12: o custo por dia é consultável", async () => {
    const c = await listInsightCosts(h.db, "2026-12-01", "2026-12-31");
    expect(c).toEqual([
      {
        day: ANCORA,
        cost_usd: 0.014,
        insight_cost_usd: 0.014,
        failed_cost_usd: 0,
        failed_runs: 0,
        input_tokens: 1000,
        output_tokens: 500,
        model: "claude-opus-5-5",
        prompt_version: PROMPT_VERSION,
      },
    ]);
  });

  it("à espera dos dados da noite não gera; às 11:00 gera com o que houver e regista o que falta", async () => {
    const dia = new Date("2026-12-15T07:00:00Z"); // 07:00 em Lisboa; os dados do gerador acabam a 14
    const llm = new FakeLlmClient(BOA);
    const w = await generateDailyInsight(deps(llm), dia, { final: false });
    expect(w).toMatchObject({ status: "waiting" });
    expect(w.status === "waiting" && w.missing.sort()).toEqual(
      ["fc_repouso", "hrv", "sono_duracao", "whoop_recovery"].sort(),
    );
    expect(llm.requests).toHaveLength(0);
    const f = await generateDailyInsight(deps(llm), dia, { final: true });
    expect(f).toMatchObject({ status: "generated", incomplete: true });
    const l = await h.db.query<{ missing: string[] }>(
      "select missing from derivados.daily_insight where day = '2026-12-15'",
    );
    expect(l.rows[0]?.missing).toHaveLength(4);
  });

  it("guarda: uma recusa dá nova tentativa com o motivo; os tokens somam-se", async () => {
    const llm = new FakeLlmClient(MA, BOA);
    const r = await generateDailyInsight(deps(llm), new Date("2026-12-16T09:00:00Z"), {
      final: true,
    });
    expect(r).toMatchObject({ status: "generated", cost_usd: 0.028 });
    expect(llm.requests).toHaveLength(2);
    expect(llm.requests[0]?.instruction).not.toContain("recusada");
    expect(llm.requests[1]?.instruction).toContain("recusada");
    expect(llm.requests[1]?.instruction).toContain("sentence");
    const l = await h.db.query<{ usage: { input_tokens: number } }>(
      "select usage from derivados.daily_insight where day = '2026-12-16'",
    );
    expect(l.rows[0]?.usage.input_tokens).toBe(2000);
  });

  it("guarda: duas recusas seguidas não gravam e lançam insight_guard", async () => {
    const llm = new FakeLlmClient(MA);
    await expect(
      generateDailyInsight(deps(llm), new Date("2026-12-17T09:00:00Z"), { final: true }),
    ).rejects.toMatchObject({ code: "insight_guard" });
    expect(llm.requests).toHaveLength(2);
    expect(
      (await h.db.query("select 1 from derivados.daily_insight where day = '2026-12-17'")).rowCount,
    ).toBe(0);
  });
});

describe("frase por métrica e concorrência", () => {
  it("uma frase por métrica recusada duas vezes é descartada; a principal passa", async () => {
    const mau = {
      sentence: BOA.sentence,
      per_metric: [
        { metric: "hrv", sentence: "A HRV desceu 4 ms." },
        { metric: "fc_repouso", sentence: "Deves descansar mais." },
      ],
    };
    const llm = new FakeLlmClient(mau);
    const r = await generateDailyInsight(deps(llm), new Date("2026-12-20T09:00:00Z"), {
      final: true,
    });
    expect(r.status).toBe("generated");
    expect(llm.requests).toHaveLength(2);
    expect(llm.requests[1]?.instruction).toContain("deves");
    const l = await h.db.query<{ per_metric: Record<string, string> }>(
      "select per_metric from derivados.daily_insight where day = '2026-12-20'",
    );
    expect(Object.keys(l.rows[0]?.per_metric ?? {})).toEqual(["hrv"]);
  });

  it("duas gerações em simultâneo gravam uma só; a que perde dá 'exists'", async () => {
    const t = new Date("2026-12-21T09:00:00Z");
    const rs = await Promise.all([
      generateDailyInsight(deps(new FakeLlmClient(BOA)), t, { final: true }),
      generateDailyInsight(deps(new FakeLlmClient(BOA)), t, { final: true }),
    ]);
    expect(rs.map((r) => r.status).sort()).toEqual(["exists", "generated"]);
    expect(
      (await h.db.query("select 1 from derivados.daily_insight where day = '2026-12-21'")).rowCount,
    ).toBe(1);
  });

  it("o custo das tentativas falhadas entra em listInsightCosts", async () => {
    const llm = new FakeLlmClient(MA);
    const t = new Date("2026-12-22T11:00:00Z");
    await runJobs(h.db, t, { reader: null, insight: deps(llm) }).catch(() => undefined);
    const c = await listInsightCosts(h.db, "2026-12-22", "2026-12-22");
    expect(c).toEqual([
      expect.objectContaining({
        day: "2026-12-22",
        cost_usd: 0.028,
        insight_cost_usd: null,
        failed_cost_usd: 0.028,
        failed_runs: 1,
        input_tokens: 2000,
        output_tokens: 1000,
      }),
    ]);
  });
});

describe("custo", () => {
  it("Opus 5.5: 4 USD/Mtok de entrada e 20 USD/Mtok de saída; a configuração sobrepõe-se", () => {
    const u = { input_tokens: 1_000_000, output_tokens: 1_000_000 };
    expect(costUsd(u, priceFor("claude-opus-5-5"))).toBe(24);
    expect(costUsd(u, priceFor("outro-modelo"))).toBeNull();
    const p = priceFor("outro-modelo", {
      LLM_PRICE_INPUT_USD_PER_MTOK: 1,
      LLM_PRICE_OUTPUT_USD_PER_MTOK: 2,
    });
    expect(costUsd(u, p)).toBe(3);
    expect(
      priceFor("claude-opus-5-5", {
        LLM_PRICE_INPUT_USD_PER_MTOK: 5,
        LLM_PRICE_OUTPUT_USD_PER_MTOK: 6,
      }),
    ).toEqual({ input: 5, output: 6 });
  });
});
