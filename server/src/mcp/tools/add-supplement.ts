import { z } from "zod";
import {
  addSupplement,
  addSupplementAdvertisedInput,
  addSupplementInput,
} from "../../domain/supplements.js";
import { defineWriteTool, toolNow } from "../registry.js";

export const addSupplementTool = defineWriteTool({
  name: "add_supplement",
  title: "Acrescentar suplemento",
  description:
    "Acrescenta um suplemento novo (nome, dose, forma, bloco do dia, com ou sem comida, atraso do lembrete). " +
    'Só chamar depois de o utilizador confirmar a frase "Nome: início, a partir de <data>". ' +
    "Recusa um nome igual ao de um suplemento ativo. Responde com summary_pt: ler essa frase ao utilizador.",
  phase: "demo",
  idempotentHint: false,
  inputSchema: addSupplementInput,
  advertisedInputSchema: addSupplementAdvertisedInput,
  outputSchema: z.object({
    id: z.string(),
    name: z.string(),
    dose: z.string(),
    form: z.string().nullable(),
    block: z.string(),
    with_food: z.boolean().nullable(),
    reminder_delay_min: z.number(),
    reason: z.string().nullable(),
    started_on: z.string(),
    summary_pt: z.string(),
  }),
  handler: (input, deps) =>
    addSupplement(deps.db, { channel: "mcp", now: toolNow(deps) }, { ...input, origin: "voz" }),
});
