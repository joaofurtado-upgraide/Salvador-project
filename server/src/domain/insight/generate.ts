// Gera e grava a frase do dia. Nada das entradas nem da frase vai para logs ou auditoria.
import type { Db } from "../../db/db.js";
import type { LlmClient, LlmUsage } from "../../llm/client.js";
import { costUsd, type Price } from "../../llm/pricing.js";
import { InsightExistsError, saveDailyInsight } from "../insights.js";
import { lisbonDay } from "../time.js";
import type { Ctx } from "../types.js";
import { checkText, failedPerMetric } from "./guard.js";
import { collectInsightInputs, type InsightInputs } from "./inputs.js";
import {
  buildInstruction,
  insightOutputSchema,
  PROMPT_VERSION,
  SYSTEM_PROMPT,
  type InsightOutput,
} from "./prompt.js";

const MAX_TOKENS = 16_000;
const MAX_TENTATIVAS = 2;

export interface InsightDeps {
  db: Db;
  llm: LlmClient;
  model: string;
  /** Preço do modelo; nulo = custo desconhecido (fica nulo na linha). */
  price: Price | null;
}

/** Duas respostas seguidas recusadas pela guarda: a frase não é gravada. */
export class InsightGuardError extends Error {
  readonly code = "insight_guard";
  constructor() {
    super("insight_guard");
    this.name = "InsightGuardError";
  }
}

export type GenerateResult =
  | { status: "exists" }
  | { status: "waiting"; missing: string[] }
  | { status: "no_data" }
  | { status: "generated"; id: string; cost_usd: number | null; incomplete: boolean };

function somar(a: LlmUsage, b: LlmUsage): LlmUsage {
  return {
    input_tokens: a.input_tokens + b.input_tokens,
    output_tokens: a.output_tokens + b.output_tokens,
  };
}

export async function insightExists(db: Db, day: string): Promise<boolean> {
  const r = await db.query("select 1 from derivados.daily_insight where day = $1 limit 1", [day]);
  return (r.rowCount ?? 0) > 0;
}

/** A frase do dia é curta: 90 s chegam, e deixam o orçamento do job para a leitura de documentos. */
export const INSIGHT_TIMEOUT_MS = 90_000;

/**
 * Gera a frase de hoje. Idempotente (uma por dia: se já existe, não gera). Com os dados da noite
 * incompletos espera (`waiting`), a menos que `final` (às 11:00): aí gera com o que houver e a
 * linha regista o que faltava em `missing`.
 */
export async function generateDailyInsight(
  deps: InsightDeps,
  now: Date,
  opts: { final: boolean },
): Promise<GenerateResult> {
  const day = lisbonDay(now);
  if (await insightExists(deps.db, day)) return { status: "exists" };
  const inputs = await collectInsightInputs(deps.db, day, now);
  if (inputs.metrics.length === 0) return { status: "no_data" };
  if (!inputs.complete && !opts.final) return { status: "waiting", missing: inputs.missing };

  let usage: LlmUsage = { input_tokens: 0, output_tokens: 0 };
  let retryReason: string | undefined;
  let valido: { out: InsightOutput; perMetric: Record<string, string>; model: string } | null =
    null;
  try {
    for (let tentativa = 0; tentativa < MAX_TENTATIVAS && !valido; tentativa++) {
      const ultima = tentativa === MAX_TENTATIVAS - 1;
      const r = await deps.llm.extract({
        model: deps.model,
        system: SYSTEM_PROMPT,
        parts: [],
        instruction: buildInstruction(inputs, retryReason),
        schema: insightOutputSchema,
        maxTokens: MAX_TOKENS,
        effort: "medium",
        timeoutMs: INSIGHT_TIMEOUT_MS,
      });
      usage = somar(usage, r.usage);
      const perMetric = perMetricRecord(r.output, inputs);
      const principal = checkText(r.output.sentence);
      const falhas = failedPerMetric(perMetric);
      if (principal.ok && (falhas.length === 0 || ultima)) {
        // Uma frase por métrica que falha duas vezes é descartada; a principal decide o resto.
        for (const f of falhas) delete perMetric[f.key];
        valido = { out: r.output, perMetric, model: r.model };
      } else {
        retryReason = principal.ok
          ? (falhas[0] as { reason: string }).reason
          : `sentence: ${principal.reason}`;
      }
    }
    if (!valido) throw new InsightGuardError();
  } catch (erro) {
    // O custo das tentativas falhadas fica no job_run (só números).
    if (erro instanceof Error) {
      Object.assign(erro, { insightUsage: usage, insightCost: costUsd(usage, deps.price) });
    }
    throw erro;
  }

  const custo = costUsd(usage, deps.price);
  const ctx: Ctx = { channel: "job", now };
  let saved;
  try {
    saved = await saveDailyInsight(deps.db, ctx, {
      day,
      sentence: valido.out.sentence.trim(),
      model: valido.model,
      per_metric: valido.perMetric,
      inputs,
      prompt_version: PROMPT_VERSION,
      usage,
      cost_usd: custo,
      missing: inputs.missing,
    });
  } catch (erro) {
    if (erro instanceof InsightExistsError) return { status: "exists" };
    throw erro;
  }
  return { status: "generated", id: saved.id, cost_usd: custo, incomplete: !inputs.complete };
}

/** Só métricas que estavam na entrada; a primeira frase de cada chave. */
function perMetricRecord(out: InsightOutput, inputs: InsightInputs): Record<string, string> {
  const validas = new Set(inputs.metrics.map((m) => m.key));
  const rec: Record<string, string> = {};
  for (const p of out.per_metric) {
    if (validas.has(p.metric) && !(p.metric in rec)) rec[p.metric] = p.sentence.trim();
  }
  return rec;
}

/** Tokens e custo acumulados até ao erro (para o job_run); só números. */
export function failedUsage(
  erro: unknown,
): { input_tokens: number; output_tokens: number; cost_usd: number | null } | undefined {
  const e = erro as { insightUsage?: LlmUsage; insightCost?: number | null } | null;
  if (!e?.insightUsage) return undefined;
  if (e.insightUsage.input_tokens + e.insightUsage.output_tokens === 0) return undefined;
  return { ...e.insightUsage, cost_usd: e.insightCost ?? null };
}
