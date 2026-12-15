import { z } from "zod";
import { confirmDocumentToolInput, confirmDocumentInputCase } from "../../domain/documents.js";
import { defineWriteTool, toolNow } from "../registry.js";

export const confirmDocumentTool = defineWriteTool({
  name: "confirm_document",
  title: "Confirmar documento",
  description:
    "Confirma um documento lido (análises): todos os marcadores sem aviso entram nos dados de uma vez, com origem documento. " +
    "Os marcadores assinalados (flags no get_document) só entram se o utilizador os aceitar um a um: passa os índices em accept_flagged. " +
    "Passa o extraction_id que veio no get_document (a extração que o utilizador viu); se o documento foi lido de novo, a confirmação falha e tens de mostrar outra vez. Se flags.probable_duplicate_of existir, diz ao utilizador que parece repetir uma análise já confirmada ANTES de confirmar. Só chamar depois de mostrar o resumo ao utilizador e ele confirmar. Se já estiver confirmado, devolve changed: false sem gravar. " +
    "Responde com confirmation_pt: ler essa frase ao utilizador.",
  phase: "v1",
  idempotentHint: true,
  inputSchema: confirmDocumentToolInput,
  outputSchema: z.object({
    document_id: z.string(),
    changed: z.boolean(),
    markers_confirmed: z.number(),
    flagged_left_out: z.number(),
    out_of_range: z.number(),
    confirmation_pt: z.string(),
  }),
  handler: (input, deps) =>
    confirmDocumentInputCase(deps.db, { channel: "mcp", now: toolNow(deps) }, input, true, true),
});
