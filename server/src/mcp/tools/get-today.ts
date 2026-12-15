import { z } from "zod";
import { getToday, getTodayInput } from "../../domain/today.js";
import { defineReadTool, toolNow } from "../registry.js";
import { parseOrDomainError } from "../validate.js";

export const getTodayTool = defineReadTool({
  name: "get_today",
  title: "Hoje",
  description:
    "Dados do ecrã Hoje: a frase do dia (insight.status ready, pending ou none; é uma interpretação da AI, " +
    "não um facto) e 4 cartões de métricas (por omissão recuperação, sono, HRV e frequência cardíaca em " +
    "repouso; o utilizador pode mudá-los com set_today_metrics). Cada cartão traz o último valor até esse dia (dos últimos 7 dias; value_day diz a que dia se refere, útil de manhã quando a noite ainda não sincronizou), a unidade, " +
    "a fonte, a média dos 30 dias anteriores a value_day e a variação em % (variation_pct) e a diferença absoluta (delta = valor - média), tudo calculado no servidor. Nas métricas que já são desvios (temperatura_desvio) variation_pct vem nulo e vale delta. Sem dados nos últimos 7 dias, value, value_day e variation_pct vêm nulos (sem dados recentes).",
  phase: "demo",
  inputSchema: getTodayInput,
  outputSchema: z.object({
    day: z.string(),
    metrics_customized: z.boolean(),
    insight: z.object({
      status: z.enum(["ready", "pending", "none"]),
      requested_day: z.string(),
      day: z.string().nullable(),
      sentence: z.string().nullable(),
      per_metric: z.record(z.string(), z.unknown()).nullable(),
      generated_at: z.string().nullable(),
      model: z.string().nullable(),
      source: z.literal("derivados"),
    }),
    cards: z.array(
      z.object({
        key: z.string(),
        name: z.string(),
        unit: z.string(),
        kind: z.enum(["physical", "brand_score"]),
        value: z.number().nullable(),
        value_day: z.string().nullable(),
        source: z.enum(["whoop", "oura", "average"]).nullable(),
        avg_30d: z.number().nullable(),
        variation_pct: z.number().nullable(),
        delta: z.number().nullable(),
      }),
    ),
  }),
  handler: async (input, deps) =>
    getToday(deps.db, parseOrDomainError(getTodayInput, input), toolNow(deps)),
});
