import { z } from "zod";
import { setMetricSource, setMetricSourceInput } from "../../domain/metric-source.js";
import { defineWriteTool } from "../registry.js";

export const setMetricSourceTool = defineWriteTool({
  name: "set_metric_source",
  title: "Escolher a fonte de uma métrica",
  description:
    "Define que fonte (average, whoop ou oura) vale para uma métrica física que as duas marcas medem (chaves de list_metrics com kind physical). " +
    "Scores de marca (Recovery, Readiness, Strain, etc.) não admitem escolha. Recalcula os dias já guardados, sem voltar a pedir às marcas. " +
    "Só chamar depois de o utilizador confirmar a métrica e a fonte. Responde com summary_pt: ler essa frase ao utilizador.",
  phase: "v1",
  idempotentHint: true,
  inputSchema: setMetricSourceInput,
  outputSchema: z.object({
    metric: z.string(),
    source: z.enum(["average", "whoop", "oura"]),
    previous_source: z.enum(["average", "whoop", "oura"]),
    days_changed: z.number().int(),
    summary_pt: z.string(),
  }),
  handler: (input, { db }) => setMetricSource(db, { channel: "mcp" }, input),
});
