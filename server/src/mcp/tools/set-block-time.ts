import { z } from "zod";
import { setBlockTime, setBlockTimeInput } from "../../domain/supplements.js";
import { defineWriteTool } from "../registry.js";

export const setBlockTimeTool = defineWriteTool({
  name: "set_block_time",
  title: "Mudar a hora de um bloco",
  description:
    "Muda a hora de um bloco do dia dos suplementos (manha, almoco, jantar, noite), em HH:MM, hora de Lisboa. " +
    "Só chamar depois de o utilizador confirmar o bloco e a nova hora. Responde com summary_pt: ler essa frase ao utilizador.",
  phase: "v1",
  idempotentHint: true,
  inputSchema: setBlockTimeInput,
  outputSchema: z.object({
    block: z.string(),
    label: z.string(),
    time: z.string(),
    summary_pt: z.string(),
  }),
  handler: (input, { db }) => setBlockTime(db, { channel: "mcp" }, input),
});
