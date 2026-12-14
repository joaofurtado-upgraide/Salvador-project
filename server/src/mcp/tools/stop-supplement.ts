import { z } from "zod";
import {
  stopSupplement,
  stopSupplementAdvertisedInput,
  stopSupplementInput,
} from "../../domain/supplements.js";
import { defineWriteTool, toolNow } from "../registry.js";

export const stopSupplementTool = defineWriteTool({
  name: "stop_supplement",
  title: "Parar suplemento",
  description:
    "Para um suplemento a partir de stopped_on (omissão: hoje): deixa de aparecer a partir desse dia e o histórico fica. " +
    'Só chamar depois de o utilizador confirmar "Nome: parado, a partir de <data>". ' +
    "Se já estiver parado, devolve o estado sem gravar. Responde com summary_pt: ler essa frase ao utilizador.",
  phase: "demo",
  idempotentHint: true,
  inputSchema: stopSupplementInput,
  advertisedInputSchema: stopSupplementAdvertisedInput,
  outputSchema: z.object({
    id: z.string(),
    name: z.string(),
    stopped_on: z.string(),
    already_stopped: z.boolean(),
    summary_pt: z.string(),
  }),
  handler: (input, deps) =>
    stopSupplement(deps.db, { channel: "mcp", now: toolNow(deps) }, { ...input, origin: "voz" }),
});
