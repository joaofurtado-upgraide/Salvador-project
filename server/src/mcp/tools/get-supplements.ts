import { z } from "zod";
import { getSupplements, getSupplementsInput } from "../../domain/supplements-read.js";
import { defineReadTool, toolNow } from "../registry.js";
import { parseOrDomainError } from "../validate.js";

export const getSupplementsTool = defineReadTool({
  name: "get_supplements",
  title: "Suplementos",
  description:
    "Suplementos em uso num dia (omissão: hoje), por bloco do dia (manhã, almoço, jantar, noite) e por ordem, " +
    "com dose, forma, se é com comida, atraso do lembrete, motivo e desde quando tem esta dose/horário. " +
    "Com include_stopped traz também os parados, com a data em que pararam.",
  phase: "demo",
  inputSchema: getSupplementsInput,
  outputSchema: z.object({
    date: z.string(),
    blocks: z.array(
      z.object({
        key: z.string(),
        label: z.string(),
        time: z.string(),
        supplements: z.array(
          z.object({
            id: z.string(),
            name: z.string(),
            dose: z.string(),
            form: z.string().nullable(),
            with_food: z.boolean().nullable(),
            reminder_delay_min: z.number(),
            reason: z.string().nullable(),
            started_on: z.string(),
            version_valid_from: z.string(),
          }),
        ),
      }),
    ),
    stopped: z
      .array(
        z.object({
          id: z.string(),
          name: z.string(),
          reason: z.string().nullable(),
          stopped_on: z.string(),
        }),
      )
      .optional(),
  }),
  handler: async (input, deps) =>
    getSupplements(deps.db, parseOrDomainError(getSupplementsInput, input), toolNow(deps)),
});
