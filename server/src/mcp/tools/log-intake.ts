import { z } from "zod";
import { logIntake, logIntakeInput } from "../../domain/intakes.js";
import { defineWriteTool, toolNow } from "../registry.js";

export const logIntakeTool = defineWriteTool({
  name: "log_intake",
  title: "Registar tomas",
  description:
    "Regista tomas de suplementos como feitas (taken) ou não feitas (not_taken) para um bloco do dia e/ou para suplementos concretos. " +
    "Só com block: aplica-se a todos os suplementos do bloco nessa data (omissão: hoje). " +
    'Para "tomei todos menos o magnésio": chamar com answer=taken e supplement_ids só com os que tomou (get_supplements dá os ids). ' +
    "Só chamar depois de o utilizador confirmar o que vai ser registado. Repetir o mesmo pedido não grava de novo (replayed). " +
    "not_taken nunca substitui uma toma já registada como feita. Responde com summary_pt: ler essa frase ao utilizador.",
  phase: "v1",
  idempotentHint: true,
  inputSchema: logIntakeInput,
  outputSchema: z.object({
    date: z.string(),
    answer: z.enum(["taken", "not_taken"]),
    recorded: z.number(),
    replayed: z.boolean(),
    items: z.array(
      z.object({
        supplement_id: z.string(),
        name: z.string(),
        block: z.string(),
        status: z.enum(["taken", "not_taken", "no_answer"]),
      }),
    ),
    summary_pt: z.string(),
  }),
  handler: (input, deps) => logIntake(deps.db, { channel: "mcp", now: toolNow(deps) }, input),
});
