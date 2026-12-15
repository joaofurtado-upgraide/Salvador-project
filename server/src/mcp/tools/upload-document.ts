import { z } from "zod";
import { DomainError } from "../../domain/errors.js";
import { log } from "../../log.js";
import { StoreError } from "../../store/original-store.js";
import { uploadDocument, uploadDocumentInput } from "../../domain/originals.js";
import { defineWriteTool, toolNow } from "../registry.js";

export const uploadDocumentTool = defineWriteTool({
  name: "upload_document",
  title: "Guardar documento",
  description:
    "Guarda um documento (PDF de análises ou fotografia) no Health Hub, tal como chegou, para ser lido a seguir. " +
    "Vem do botão + do ecrã, que entrega o ficheiro em content_base64. Só chamar quando o utilizador escolheu o ficheiro. " +
    "Se o mesmo ficheiro já existir, devolve o existente (duplicate: true) sem gravar de novo. " +
    "Responde com confirmation_pt: ler essa frase ao utilizador.",
  phase: "v1",
  idempotentHint: true,
  inputSchema: uploadDocumentInput,
  outputSchema: z.object({
    document_id: z.string(),
    status: z.enum(["unread", "pending", "confirmed", "rejected", "read_error"]),
    duplicate: z.boolean(),
    confirmation_pt: z.string(),
  }),
  handler: async (input, deps) => {
    if (!deps.store) throw new Error("store_not_configured");
    let r;
    try {
      r = await uploadDocument(deps.db, deps.store, { channel: "mcp", now: toolNow(deps) }, input, {
        onDocumentStored: deps.onDocumentStored,
      });
    } catch (e) {
      if (e instanceof StoreError) {
        log.error("documents.store_failed", { error_code: e.code });
        throw new DomainError(
          "INVALID_STATE",
          "Não consegui guardar agora. Tenta outra vez daqui a pouco.",
        );
      }
      throw e;
    }
    return {
      document_id: r.document_id,
      status: r.status,
      duplicate: r.duplicate,
      confirmation_pt: r.duplicate
        ? "Já existia."
        : r.status === "read_error"
          ? "Guardado, mas o PDF tem palavra-passe e não o consigo ler."
          : "Guardado. Vou ler e aviso no Claude.",
    };
  },
});
