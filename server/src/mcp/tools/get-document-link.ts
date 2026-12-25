import { z } from "zod";
import { getDocumentLink, getDocumentLinkInput } from "../../domain/archive.js";
import { log } from "../../log.js";
import { defineReadTool } from "../registry.js";
import { parseOrDomainError } from "../validate.js";

export const getDocumentLinkTool = defineReadTool({
  name: "get_document_link",
  title: "Ligação ao original",
  description:
    "Devolve uma ligação para abrir o ficheiro original de um documento (PDF ou fotografia). " +
    "Se available for false não há ficheiro (documento de demonstração, nota ou armazenamento " +
    "indisponível): lê message_pt ao utilizador. A ligação pode expirar (expires_at).",
  phase: "v1",
  inputSchema: getDocumentLinkInput,
  outputSchema: z.object({
    document_id: z.string(),
    available: z.boolean(),
    url: z.string().nullable(),
    expires_at: z.string().nullable(),
    message_pt: z.string(),
  }),
  handler: async (input, deps) => {
    const r = await getDocumentLink(
      deps.db,
      deps.store,
      parseOrDomainError(getDocumentLinkInput, input),
    );
    if (!r.available) log.info("documents.link_unavailable", { document_id: r.document_id });
    return r;
  },
});
