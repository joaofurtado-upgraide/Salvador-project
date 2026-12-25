import { z } from "zod";
import { rejectDocument, rejectDocumentInput } from "../../domain/documents.js";
import { defineWriteTool, toolNow } from "../registry.js";

export const rejectDocumentTool = defineWriteTool({
  name: "reject_document",
  title: "Rejeitar documento",
  description:
    "Rejeita um documento lido: nada dele entra nos dados. O ficheiro original e o texto ficam no arquivo. " +
    "Só chamar depois de o utilizador pedir. Se já estiver rejeitado, devolve changed: false. " +
    "Responde com confirmation_pt: ler essa frase ao utilizador.",
  phase: "v1",
  idempotentHint: true,
  inputSchema: rejectDocumentInput,
  outputSchema: z.object({
    document_id: z.string(),
    changed: z.boolean(),
    confirmation_pt: z.string(),
  }),
  handler: (input, deps) => rejectDocument(deps.db, { channel: "mcp", now: toolNow(deps) }, input),
});
