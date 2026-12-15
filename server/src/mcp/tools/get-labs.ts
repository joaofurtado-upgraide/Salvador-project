import { z } from "zod";
import { getLabs, getLabsInput } from "../../domain/labs-read.js";
import { defineReadTool } from "../registry.js";
import { parseOrDomainError } from "../validate.js";

const nulo = (t: z.ZodType) => t.nullable();

export const getLabsTool = defineReadTool({
  name: "get_labs",
  title: "Análises",
  description:
    "Marcadores de análises clínicas confirmados pelo utilizador (documentos pendentes nunca aparecem). " +
    "view=latest devolve o valor mais recente de cada marcador; view=history devolve todos, por marcador e data. " +
    "Cada linha traz valor, unidade original, valor convertido, referência, se está fora da referência " +
    "(out_of_range: low ou high, calculado no servidor; ref_status: low, normal, high ou unknown se não há referência numérica, só face ao laboratório), data de colheita, laboratório, documento de origem e variation_pct (variação em % face à colheita anterior do mesmo marcador na mesma unidade, calculada no servidor). " +
    "Apresenta factos, sem diagnosticar. Se truncated for true, só vieram as colheitas mais recentes " +
    "que cabem na resposta: pedir por marker ou por from/to.",
  phase: "demo",
  inputSchema: getLabsInput,
  outputSchema: z.object({
    view: z.enum(["latest", "history"]),
    count: z.number(),
    out_of_range_count: z.number(),
    truncated: z.boolean(),
    labs: z.array(
      z.object({
        marker: z.string(),
        value: nulo(z.number()),
        value_text: nulo(z.string()),
        unit: nulo(z.string()),
        value_converted: nulo(z.number()),
        unit_converted: nulo(z.string()),
        ref_low: nulo(z.number()),
        ref_high: nulo(z.number()),
        ref_text: nulo(z.string()),
        out_of_range: nulo(z.enum(["low", "high"])),
        ref_status: z.enum(["low", "normal", "high", "unknown"]),
        collected_on: z.string(),
        lab: nulo(z.string()),
        document_id: z.string(),
        origin: z.string(),
        variation_pct: nulo(z.number()),
      }),
    ),
  }),
  handler: async (input, deps) => getLabs(deps.db, parseOrDomainError(getLabsInput, input)),
});
