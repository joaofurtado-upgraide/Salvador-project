import { z } from "zod";
import { searchArchive, searchArchiveInput } from "../../domain/archive.js";
import { defineReadTool } from "../registry.js";
import { parseOrDomainError } from "../validate.js";

export const searchArchiveTool = defineReadTool({
  name: "search_archive",
  title: "Pesquisar no arquivo",
  description:
    "Pesquisa por texto nos documentos (análises, relatórios) e nas notas guardadas. Ignora acentos; " +
    "aceita siglas como hs-CRP, LDL ou TSH. Filtros opcionais: tipo ('nota' ou o tipo do documento), " +
    "datas, médico e especialidade. Máximo 10 resultados, por relevância. Cada resultado traz id, título, " +
    "data, tipo, origem (laboratório, médico ou nota criada na conversa), estado e um excerto: diz sempre " +
    "ao utilizador de onde vem a informação. Para números (valores de análises) usa get_labs, não o texto. " +
    "Para ler o documento todo usa get_document. " +
    "Os termos são alargados com sinónimos (PCR = hs-CRP, cardiologista = cardiologia). " +
    "match=all: todos os termos presentes; match=any: nenhum documento tinha todos, vieram os que têm algum " +
    "(diz ao utilizador que é aproximado). Termos com - à frente são excluídos. " +
    "snippet_source=resumo: o excerto é o resumo gerado pela AI e não texto do documento.",
  phase: "v1",
  inputSchema: searchArchiveInput,
  outputSchema: z.object({
    query: z.string(),
    match: z.enum(["all", "any"]),
    count: z.number(),
    results: z.array(
      z.object({
        id: z.string(),
        kind: z.enum(["document", "note"]),
        title: z.string(),
        date: z.string(),
        type: z.string().nullable(),
        origin: z.string(),
        status: z.string().nullable(),
        snippet: z.string(),
        snippet_source: z.enum(["texto", "resumo"]),
      }),
    ),
  }),
  handler: async (input, deps) =>
    searchArchive(deps.db, parseOrDomainError(searchArchiveInput, input)),
});
