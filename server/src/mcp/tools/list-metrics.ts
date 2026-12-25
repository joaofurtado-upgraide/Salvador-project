import { z } from "zod";
import { listMetricsOverview } from "../../domain/metrics-overview.js";
import { defineReadTool } from "../registry.js";

export const listMetrics = defineReadTool({
  name: "list_metrics",
  title: "Métricas disponíveis",
  description:
    "Lista as métricas diárias conhecidas (Whoop e Oura): chave, nome, unidade, tipo (physical ou brand_score), " +
    "regra de fonte em uso, intervalo de dias com dados e se aparece no cartão de hoje. " +
    "Os scores de marca (Recovery, Readiness, Strain) são separados e nunca se misturam.",
  phase: "demo",
  inputSchema: z.strictObject({}),
  outputSchema: z.object({
    metrics: z.array(
      z.object({
        key: z.string(),
        name: z.string(),
        unit: z.string(),
        kind: z.enum(["physical", "brand_score"]),
        source_rule: z.string(),
        available_from: z.string().nullable(),
        available_to: z.string().nullable(),
        today_card: z.boolean(),
      }),
    ),
  }),
  handler: async (_input, { db }) => ({ metrics: await listMetricsOverview(db) }),
});
