import { z } from "zod";
import { getSupplementChanges, getSupplementChangesInput } from "../../domain/supplements-read.js";
import { defineReadTool } from "../registry.js";
import { parseOrDomainError } from "../validate.js";

export const getSupplementChangesTool = defineReadTool({
  name: "get_supplement_changes",
  title: "Histórico de suplementos",
  description:
    "Histórico de mudanças de suplementos (início, dose, horário, forma, paragem, retoma) por data de efeito, " +
    "com o antes e o depois e uma frase curta em português (summary_pt). Filtra por intervalo e por suplemento. " +
    "Máximo de 250 linhas e 90 000 caracteres: se truncated for true, ficaram as mais recentes (reduzir o período).",
  phase: "demo",
  inputSchema: getSupplementChangesInput,
  outputSchema: z.object({
    count: z.number(),
    changes: z.array(
      z.object({
        supplement_id: z.string(),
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
        field: z.string().nullable(),
        before: z.record(z.string(), z.unknown()).nullable(),
        after: z.record(z.string(), z.unknown()).nullable(),
        effective_date: z.string(),
        recorded_at: z.string(),
        origin: z.string(),
        summary_pt: z.string(),
      }),
    ),
    truncated: z.boolean(),
  }),
  handler: async (input, deps) =>
    getSupplementChanges(deps.db, parseOrDomainError(getSupplementChangesInput, input)),
});
