import { z } from "zod";
import { setTodayMetrics, setTodayMetricsInput } from "../../domain/today.js";
import { defineWriteTool } from "../registry.js";

export const setTodayMetricsTool = defineWriteTool({
  name: "set_today_metrics",
  title: "Escolher as métricas do ecrã Hoje",
  description:
    "Define as 4 métricas (chaves de list_metrics, sem repetir) que o ecrã Hoje mostra, pela ordem dos cartões. " +
    "Só chamar depois de o utilizador confirmar a escolha. Se já for essa a escolha, não grava (changed: false). " +
    "Responde com summary_pt: ler essa frase ao utilizador.",
  phase: "demo",
  idempotentHint: true,
  inputSchema: setTodayMetricsInput,
  outputSchema: z.object({
    changed: z.boolean(),
    metrics: z.array(z.string()),
    summary_pt: z.string(),
  }),
  handler: (input, { db }) => setTodayMetrics(db, { channel: "mcp" }, input),
});
