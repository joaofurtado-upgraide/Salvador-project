import { z } from "zod";
import { searchArchive, searchArchiveInput } from "../../domain/archive.js";
import { defineReadTool } from "../registry.js";
import { parseOrDomainError } from "../validate.js";

export const searchArchiveTool = defineReadTool({
  name: "search_archive",
  title: "Pesquisar no arquivo",
  description:
    "Pesquisa no arquivo: documentos (análises, relatórios) e notas guardadas, por texto e, quando ligada, também por significado. Ignora acentos; " +
    "aceita siglas como hs-CRP, LDL ou TSH. Filtros opcionais: tipo ('nota' ou o tipo do documento), " +
    "datas, médico e especialidade. Máximo 10 resultados, por relevância. Cada resultado traz id, título, " +
    "data, tipo, origem (laboratório, médico ou nota criada na conversa), estado e um excerto: diz sempre " +
    "ao utilizador de onde vem a informação. Para números (valores de análises) usa get_labs, não o texto. " +
    "Para ler o documento todo usa get_document. " +
    "Os termos são alargados com sinónimos (PCR = hs-CRP, cardiologista = cardiologia). " +
    "match diz respeito só à parte de texto: all = todos os termos presentes; any = nenhum documento tinha " +
    "todos, vieram os que têm algum (diz ao utilizador que é aproximado). Termos com - à frente são excluídos. " +
    "snippet_source=resumo: o excerto é o resumo gerado pela AI e não texto do documento. " +
    "retrieval=hybrid: a pesquisa foi por significado além do texto (acha paráfrases, outra língua e " +
    "sinónimos); snippet_source=pedaço: o documento veio por significado e o excerto é o pedaço mais " +
    "próximo, sem o termo exato (diz ao utilizador que é aproximado). retrieval=text: só texto. " +
    "via=significado: só a pesquisa por significado trouxe este resultado, é uma correspondência " +
    "aproximada (o termo pode não estar no documento, e o excerto pode ser o resumo da AI ou o título): " +
    "diz sempre ao utilizador, ao responder, que é aproximado. via=texto: o texto do documento corresponde.",
  phase: "v1",
  inputSchema: searchArchiveInput,
  outputSchema: z.object({
    query: z.string(),
    match: z.enum(["all", "any"]),
    retrieval: z.enum(["text", "hybrid"]),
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
        snippet_source: z.enum(["texto", "resumo", "pedaço"]),
        via: z.enum(["texto", "significado"]),
      }),
    ),
  }),
  handler: async (input, deps) =>
    searchArchive(deps.db, parseOrDomainError(searchArchiveInput, input), deps.rag ?? {}),
});
