import { z } from "zod";
import { saveNote, saveNoteInput } from "../../domain/notes.js";
import { defineWriteTool } from "../registry.js";

export const addNoteTool = defineWriteTool({
  name: "add_note",
  title: "Guardar nota no arquivo",
  description:
    "Guarda uma nota no arquivo (texto tal e qual, com fontes opcionais). Só chamar quando o utilizador pede " +
    '("guarda isto…") e depois de ele confirmar o texto. Fica no arquivo: nunca é um facto confirmado. ' +
    "Responde com confirmation_pt: ler essa frase ao utilizador.",
  phase: "demo",
  idempotentHint: false,
  inputSchema: saveNoteInput,
  outputSchema: z.object({
    id: z.string(),
    created_at: z.string(),
    topic: z.string().nullable(),
    sources: z.array(z.object({ title: z.string(), url: z.string() })),
    confirmation_pt: z.string(),
  }),
  handler: async (input, { db }) => {
    const n = await saveNote(db, { channel: "mcp" }, input);
    return {
      id: n.id,
      created_at: n.created_at.toISOString(),
      topic: n.topic,
      sources: n.sources,
      confirmation_pt: `Nota guardada no arquivo${n.topic ? ` (${n.topic})` : ""}.`,
    };
  },
});
