import { z } from "zod";
import { getMetrics, getMetricsInput } from "../../domain/metrics-read.js";
import { defineReadTool, toolNow } from "../registry.js";
import { parseOrDomainError } from "../validate.js";

const fonte = z.enum(["whoop", "oura", "average", "mixed"]);

export const getMetricsTool = defineReadTool({
  name: "get_metrics",
  title: "Métricas",
  description:
    "Séries de 1 a 6 métricas diárias (Whoop e Oura) entre duas datas, já agregadas no servidor: dia, semana ou mês " +
    "(auto: até 62 dias por dia, até 366 por semana, acima por mês). Por métrica devolve unidade, a série " +
    "(valor, valor de cada marca, fonte usada, dias com dados), a média do período, a média dos 30 dias anteriores " +
    '("face ao normal"), os dias em falta e os dias em que as marcas divergem. Os scores de marca (Recovery, ' +
    "Readiness, Strain) são separados e nunca se misturam. Traz também as mudanças de suplementos no intervalo, " +
    "para marcar nos gráficos. Usa sempre estes números, nunca estimativas.",
  phase: "demo",
  inputSchema: getMetricsInput,
  outputSchema: z.object({
    from: z.string(),
    to: z.string(),
    metrics: z.array(
      z.object({
        key: z.string(),
        name: z.string(),
        unit: z.string(),
        kind: z.enum(["physical", "brand_score"]),
        granularity: z.enum(["day", "week", "month"]),
        series: z.array(
          z.object({
            period_start: z.string(),
            value: z.number().nullable(),
            whoop: z.number().nullable(),
            oura: z.number().nullable(),
            source_used: fonte,
            days_with_data: z.number(),
          }),
        ),
        period_avg: z.number().nullable(),
        prev_30d_avg: z.number().nullable(),
        missing_days: z.number(),
        divergent_days: z.number().nullable(),
      }),
    ),
    events: z.array(
      z.object({
        effective_date: z.string(),
        supplement: z.string(),
        change_type: z.enum([
          "start",
          "dose",
          "time",
          "form",
          "food",
          "reminder",
          "stop",
          "resume",
        ]),
        summary_pt: z.string(),
      }),
    ),
    truncated: z.boolean(),
  }),
  handler: async (input, deps) =>
    getMetrics(deps.db, parseOrDomainError(getMetricsInput, input), toolNow(deps)),
});
