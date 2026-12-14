import { z } from "zod";
import { getDailyInsight, getDailyInsightInput } from "../../domain/insights.js";
import { defineReadTool, toolNow } from "../registry.js";
import { parseOrDomainError } from "../validate.js";

export const getDailyInsightTool = defineReadTool({
  name: "get_daily_insight",
  title: "Frase do dia",
  description:
    "Frase do dia gerada pela AI para um dia (omissão: hoje). status ready: há frase desse dia. " +
    'pending: ainda não há; devolve a mais recente anterior, com o seu dia (dizer "de ontem", etc.). ' +
    "none: nunca houve. É uma interpretação da AI (source derivados), não um facto confirmado.",
  phase: "demo",
  inputSchema: getDailyInsightInput,
  outputSchema: z.object({
    status: z.enum(["ready", "pending", "none"]),
    requested_day: z.string(),
    day: z.string().nullable(),
    sentence: z.string().nullable(),
    per_metric: z.record(z.string(), z.unknown()).nullable(),
    generated_at: z.string().nullable(),
    model: z.string().nullable(),
    source: z.literal("derivados"),
  }),
  handler: async (input, deps) =>
    getDailyInsight(deps.db, parseOrDomainError(getDailyInsightInput, input), toolNow(deps)),
});
