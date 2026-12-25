import { z } from "zod";
import {
  MEASUREMENT_TYPES,
  getMeasurements,
  getMeasurementsInput,
} from "../../domain/measurements.js";
import { defineReadTool, toolNow } from "../registry.js";
import { parseOrDomainError } from "../validate.js";

export const getMeasurementsTool = defineReadTool({
  name: "get_measurements",
  title: "Medições",
  description:
    "Medições registadas pelo utilizador (tensão arterial, peso, glicemia, temperatura corporal, frequência cardíaca) " +
    "de um tipo, por ordem cronológica, com a média de cada campo numérico no período (omissão: últimos 30 dias). " +
    "Não inclui medições substituídas. Unidades: mmHg, kg, mg/dL, °C, bpm (o sufixo do campo diz a unidade). " +
    "Máximo de 300 linhas e 90 000 caracteres: se truncated for true, ficaram as mais recentes (reduzir o período).",
  phase: "demo",
  inputSchema: getMeasurementsInput,
  outputSchema: z.object({
    type: z.enum(MEASUREMENT_TYPES),
    from: z.string(),
    to: z.string(),
    count: z.number(),
    measurements: z.array(
      z.object({
        id: z.string(),
        measured_at: z.string(),
        values: z.record(z.string(), z.number()),
        origin: z.enum(["voz", "atalho", "setup"]),
        note: z.string().nullable(),
      }),
    ),
    period_avg: z.record(z.string(), z.number()),
    truncated: z.boolean(),
  }),
  handler: async (input, deps) =>
    getMeasurements(deps.db, parseOrDomainError(getMeasurementsInput, input), toolNow(deps)),
});
