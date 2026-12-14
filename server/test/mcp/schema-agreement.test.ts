import { Ajv, addFormats } from "@modelcontextprotocol/server/validators/ajv";
import { describe, expect, it } from "vitest";
import {
  recordMeasurementAdvertisedInput,
  recordMeasurementInput,
} from "../../src/domain/measurements.js";
import { z } from "zod";

// O esquema anunciado (raiz object) tem de aceitar tudo o que o caso de uso aceita e recusar
// o que é inválido por forma. A ligação tipo-valores só o caso de uso a valida.
const ajv = new Ajv({ strict: false });
addFormats(ajv);
const jsonSchema: Record<string, unknown> = {
  ...z.toJSONSchema(recordMeasurementAdvertisedInput, {
    io: "input",
    target: "draft-2020-12",
  }),
};
delete jsonSchema["$schema"];
const anunciado = ajv.compile(jsonSchema);

const bp = { systolic_mmhg: 140, diastolic_mmhg: 90 };
const casos: Array<[string, unknown]> = [
  ["tensão", { type: "blood_pressure", values: bp }],
  ["tensão com pulso", { type: "blood_pressure", values: { ...bp, pulse_bpm: 70 } }],
  ["peso", { type: "weight", values: { kg: 80 } }],
  ["glicemia", { type: "glucose", values: { mg_dl: 100 } }],
  ["temperatura", { type: "body_temperature", values: { celsius: 36 } }],
  ["frequência cardíaca", { type: "heart_rate", values: { bpm: 60 } }],
  ["peso mínimo", { type: "weight", values: { kg: 20 } }],
  ["peso máximo", { type: "weight", values: { kg: 400 } }],
  ["peso abaixo do mínimo", { type: "weight", values: { kg: 19 } }],
  ["peso acima do máximo", { type: "weight", values: { kg: 401 } }],
  ["sistólica abaixo do mínimo", { type: "blood_pressure", values: { ...bp, systolic_mmhg: 59 } }],
  ["campo desconhecido em values", { type: "weight", values: { kg: 80, extra: 1 } }],
  ["campo desconhecido", { type: "weight", values: { kg: 80 }, extra: 1 }],
  ["nota 1", { type: "weight", values: { kg: 80 }, note: "a" }],
  ["nota 500", { type: "weight", values: { kg: 80 }, note: "a".repeat(500) }],
  ["nota 501", { type: "weight", values: { kg: 80 }, note: "a".repeat(501) }],
  ["nota vazia", { type: "weight", values: { kg: 80 }, note: "" }],
  ["measured_at Z", { type: "weight", values: { kg: 80 }, measured_at: "2026-12-14T09:30:00Z" }],
  [
    "measured_at com offset",
    { type: "weight", values: { kg: 80 }, measured_at: "2026-12-14T09:30:00+01:00" },
  ],
  [
    "measured_at sem fuso",
    { type: "weight", values: { kg: 80 }, measured_at: "2026-12-14T09:30:00" },
  ],
  ["measured_at só data", { type: "weight", values: { kg: 80 }, measured_at: "2026-12-14" }],
  ["tipo desconhecido", { type: "sono", values: { kg: 80 } }],
  ["sem values", { type: "weight" }],
];

describe("esquema anunciado vs caso de uso", () => {
  for (const [nome, amostra] of casos) {
    it(`concordam: ${nome}`, () => {
      const useCase = recordMeasurementInput.safeParse(amostra).success;
      const anunc = anunciado(amostra);
      expect(anunc, nome).toBe(useCase);
    });
  }

  it("tipo e values trocados: só o caso de uso recusa (limite conhecido do esquema anunciado)", () => {
    const trocado = { type: "weight", values: { bpm: 60 } };
    expect(recordMeasurementInput.safeParse(trocado).success).toBe(false);
  });
});
