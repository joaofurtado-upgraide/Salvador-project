import { z } from "zod";
import { getDocument, getDocumentInput } from "../../domain/archive.js";
import { defineReadTool } from "../registry.js";
import { parseOrDomainError } from "../validate.js";

const nulo = (t: z.ZodType) => t.nullable();

export const getDocumentTool = defineReadTool({
  name: "get_document",
  title: "Ler documento",
  description:
    "Devolve um documento ou nota: metadados, origem, estado, flags, marcadores e o texto em blocos " +
    "de 8 000 caracteres (page; text_pages diz quantos há). Nunca devolve o ficheiro. " +
    "markers_source indica se os marcadores estão confirmados ou extraídos e ainda por confirmar: " +
    "no segundo caso diz ao utilizador que ainda não os confirmou e usa extraction_id em confirm_document. Marcadores extraídos com flags (por rever) só entram se o utilizador os aceitar: accept_flagged usa o index de cada marcador. Apresenta factos, sem diagnosticar.",
  phase: "v1",
  inputSchema: getDocumentInput,
  outputSchema: z.object({
    id: z.string(),
    kind: z.enum(["document", "note"]),
    title: z.string(),
    type: nulo(z.string()),
    date: z.string(),
    origin: z.string(),
    status: nulo(z.string()),
    flags: z.record(z.string(), z.unknown()),
    filename: nulo(z.string()),
    mime_type: nulo(z.string()),
    page_count: z.number(),
    language: nulo(z.string()),
    summary_pt: nulo(z.string()),
    tags: z.array(z.string()),
    markers_source: z.enum(["confirmados", "extraidos_por_confirmar", "nenhum"]),
    extraction_id: nulo(z.string()),
    markers: z.array(
      z.object({
        index: nulo(z.number()),
        marker: z.string(),
        printed_name: nulo(z.string()),
        comparator: nulo(z.enum(["<", ">"])),
        flags: z.array(z.string()),
        value: nulo(z.number()),
        value_text: nulo(z.string()),
        unit: nulo(z.string()),
        ref_low: nulo(z.number()),
        ref_high: nulo(z.number()),
        ref_text: nulo(z.string()),
        out_of_range: nulo(z.enum(["low", "high"])),
        collected_on: nulo(z.string()),
      }),
    ),
    text: z.string(),
    text_page: z.number(),
    text_pages: z.number(),
  }),
  handler: async (input, deps) => getDocument(deps.db, parseOrDomainError(getDocumentInput, input)),
});
