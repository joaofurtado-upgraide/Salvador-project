import { z } from "zod";
import { getIntakes, getIntakesInput } from "../../domain/intakes-read.js";
import { defineReadTool, toolNow } from "../registry.js";
import { parseOrDomainError } from "../validate.js";

const adesao = z.object({
  pct: z.number().nullable(),
  expected: z.number(),
  taken: z.number(),
});

export const getIntakesTool = defineReadTool({
  name: "get_intakes",
  title: "Tomas",
  description:
    "Tomas de suplementos por dia e bloco entre duas datas (máximo 92 dias), com o estado de cada uma: " +
    "taken, not_taken, no_answer, ou pending (devia ter sido tomado mas ainda não há resposta). " +
    "Traz a aderência em percentagem (tomas feitas sobre o total esperado), por suplemento e no total, calculada no servidor.",
  phase: "demo",
  inputSchema: getIntakesInput,
  outputSchema: z.object({
    from: z.string(),
    to: z.string(),
    days: z.array(
      z.object({
        day: z.string(),
        blocks: z.array(
          z.object({
            key: z.string(),
            label: z.string(),
            time: z.string(),
            supplements: z.array(
              z.object({
                name: z.string(),
                status: z.enum(["taken", "not_taken", "no_answer", "pending"]),
              }),
            ),
          }),
        ),
      }),
    ),
    adherence: z.object({
      total_pct: z.number().nullable(),
      expected: z.number(),
      taken: z.number(),
      by_supplement: z.array(adesao.extend({ supplement_id: z.string(), name: z.string() })),
    }),
  }),
  handler: async (input, deps) =>
    getIntakes(deps.db, parseOrDomainError(getIntakesInput, input), toolNow(deps)),
});
