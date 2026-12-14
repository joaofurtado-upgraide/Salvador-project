import { z } from "zod";
import {
  MEASUREMENT_TYPES,
  recordMeasurement,
  recordMeasurementAdvertisedInput,
  recordMeasurementInput,
} from "../../domain/measurements.js";
import { defineWriteTool } from "../registry.js";

export const addMeasurement = defineWriteTool({
  name: "add_measurement",
  title: "Registar medição",
  description:
    "Grava uma medição feita pelo utilizador (tensão arterial, peso, glicemia, temperatura corporal, frequência cardíaca). " +
    "Só chamar depois de ele confirmar o que vai ser gravado, com data e hora. " +
    'Unidades: tensão em mmHg ("14/8" significa 140/80), peso em kg, glicemia em mg/dL, temperatura em °C, ' +
    "frequência cardíaca em bpm. Se faltar measured_at (ISO 8601 com fuso), usa-se o momento atual. " +
    "Recusa duplicados feitos há menos de 10 minutos.",
  phase: "demo",
  idempotentHint: false,
  inputSchema: recordMeasurementInput,
  advertisedInputSchema: recordMeasurementAdvertisedInput,
  outputSchema: z.object({
    id: z.string(),
    type: z.enum(MEASUREMENT_TYPES),
    values: z.record(z.string(), z.number()),
    measured_at: z.string(),
    note: z.string().nullable(),
    origin: z.enum(["voz", "atalho", "setup"]),
  }),
  handler: async (input, { db }) => {
    const m = await recordMeasurement(db, { channel: "mcp" }, { ...input, origin: "voz" });
    return {
      id: m.id,
      type: m.type,
      values: m.values,
      measured_at: new Date(m.measured_at).toISOString(),
      note: m.note,
      origin: m.origin,
    };
  },
});
