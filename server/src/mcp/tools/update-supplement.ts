import { z } from "zod";
import {
  updateSupplement,
  updateSupplementAdvertisedInput,
  updateSupplementInput,
} from "../../domain/supplements.js";
import { defineWriteTool, toolNow } from "../registry.js";

export const updateSupplementTool = defineWriteTool({
  name: "update_supplement",
  title: "Alterar suplemento",
  description:
    "Altera a dose, a forma, o bloco do dia, o com/sem comida ou o atraso do lembrete de um suplemento, " +
    "a partir de effective_from (omissão: hoje; 'a partir de amanhã' é o dia seguinte). " +
    "Cria uma versão nova e regista a mudança no histórico; nada do passado é apagado. " +
    'Só chamar depois de o utilizador confirmar "Nome: antes → depois, a partir de <data>". ' +
    "Se nada mudar, não grava (changed: false). Responde com summary_pt: ler essa frase ao utilizador.",
  phase: "demo",
  idempotentHint: true,
  inputSchema: updateSupplementInput,
  advertisedInputSchema: updateSupplementAdvertisedInput,
  outputSchema: z.object({
    id: z.string(),
    name: z.string(),
    changed: z.boolean(),
    version: z.object({
      valid_from: z.string(),
      valid_to: z.string().nullable(),
      dose: z.string(),
      form: z.string().nullable(),
      block: z.string(),
      with_food: z.boolean().nullable(),
      reminder_delay_min: z.number(),
    }),
    summary_pt: z.string(),
  }),
  handler: (input, deps) =>
    updateSupplement(deps.db, { channel: "mcp", now: toolNow(deps) }, { ...input, origin: "voz" }),
});
