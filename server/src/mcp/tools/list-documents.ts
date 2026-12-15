import { z } from "zod";
import { listDocuments, listDocumentsInput } from "../../domain/archive.js";
import { defineReadTool } from "../registry.js";
import { parseOrDomainError } from "../validate.js";

export const listDocumentsTool = defineReadTool({
  name: "list_documents",
  title: "Documentos e notas",
  description:
    "Lista documentos (análises, relatórios, fotografias) e notas, do mais recente para o mais antigo. " +
    "Cada linha traz tipo, data, origem, estado, número de páginas (lotes de fotografias contam como " +
    "um documento), número de marcadores e quantos estão fora da referência. Filtros: estado, tipo " +
    "('nota' para notas), datas. Contagens: markers_source=confirmados vêm das análises confirmadas; " +
    "extraidos são da leitura automática, ainda por confirmar (diz isso ao utilizador); null: sem " +
    "marcadores. Se truncated for true, só vieram os mais recentes: filtra por datas.",
  phase: "v1",
  inputSchema: listDocumentsInput,
  outputSchema: z.object({
    count: z.number(),
    truncated: z.boolean(),
    documents: z.array(
      z.object({
        id: z.string(),
        kind: z.enum(["document", "note"]),
        title: z.string(),
        date: z.string(),
        type: z.string().nullable(),
        origin: z.string(),
        status: z.string().nullable(),
        page_count: z.number(),
        marker_count: z.number(),
        out_of_range_count: z.number(),
        markers_source: z.enum(["confirmados", "extraidos"]).nullable(),
      }),
    ),
  }),
  handler: async (input, deps) =>
    listDocuments(deps.db, parseOrDomainError(listDocumentsInput, input)),
});
