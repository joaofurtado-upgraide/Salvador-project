import { Ajv, addFormats } from "@modelcontextprotocol/server/validators/ajv";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import {
  addSupplementAdvertisedInput,
  addSupplementInput,
  setBlockTimeInput,
  stopSupplementAdvertisedInput,
  stopSupplementInput,
  updateSupplementAdvertisedInput,
  updateSupplementInput,
} from "../../src/domain/supplements.js";
import { logIntakeInput } from "../../src/domain/intakes.js";

const ajv = new Ajv({ strict: false });
addFormats(ajv);
function compilar(s: z.ZodType) {
  const j: Record<string, unknown> = {
    ...z.toJSONSchema(s, { io: "input", target: "draft-2020-12" }),
  };
  delete j["$schema"];
  return { validate: ajv.compile(j), json: j };
}

const ID = "00000000-0000-4000-8000-000000000000";
const pares: Array<[string, z.ZodType, z.ZodType, Array<[string, unknown]>]> = [
  [
    "add_supplement",
    addSupplementInput,
    addSupplementAdvertisedInput,
    [
      ["mínimo", { name: "A", dose: "1", block: "noite" }],
      [
        "completo",
        {
          name: "A",
          dose: "1",
          form: "f",
          block: "manha",
          with_food: true,
          reminder_delay_min: 15,
          reason: "r",
          started_on: "2026-12-14",
        },
      ],
      ["bloco inválido", { name: "A", dose: "1", block: "tarde" }],
      ["atraso 14", { name: "A", dose: "1", block: "noite", reminder_delay_min: 14 }],
      ["atraso 720", { name: "A", dose: "1", block: "noite", reminder_delay_min: 720 }],
      ["atraso 721", { name: "A", dose: "1", block: "noite", reminder_delay_min: 721 }],
      ["data inválida", { name: "A", dose: "1", block: "noite", started_on: "ontem" }],
      ["sem nome", { dose: "1", block: "noite" }],
      ["campo extra", { name: "A", dose: "1", block: "noite", extra: 1 }],
    ],
  ],
  [
    "update_supplement",
    updateSupplementInput,
    updateSupplementAdvertisedInput,
    [
      ["só id", { id: ID }],
      ["dose", { id: ID, dose: "2" }],
      [
        "tudo",
        {
          id: ID,
          dose: "2",
          form: "f",
          block: "almoco",
          with_food: false,
          reminder_delay_min: 30,
          effective_from: "2026-12-15",
        },
      ],
      ["id inválido", { id: "x", dose: "2" }],
      ["sem id", { dose: "2" }],
      ["bloco inválido", { id: ID, block: "tarde" }],
      ["atraso 14", { id: ID, reminder_delay_min: 14 }],
      ["data inválida", { id: ID, effective_from: "amanhã" }],
    ],
  ],
  [
    "stop_supplement",
    stopSupplementInput,
    stopSupplementAdvertisedInput,
    [
      ["só id", { id: ID }],
      ["completo", { id: ID, stopped_on: "2026-12-14", reason: "r" }],
      ["id inválido", { id: "x" }],
      ["data inválida", { id: ID, stopped_on: "x" }],
      ["motivo vazio", { id: ID, reason: "" }],
    ],
  ],
  [
    "set_block_time",
    setBlockTimeInput,
    setBlockTimeInput,
    [
      ["válido", { block: "jantar", time: "20:30" }],
      ["24:00", { block: "jantar", time: "24:00" }],
      ["sem zero", { block: "jantar", time: "9:00" }],
      ["bloco inválido", { block: "tarde", time: "10:00" }],
    ],
  ],
  [
    "log_intake",
    logIntakeInput,
    logIntakeInput,
    [
      ["bloco", { answer: "taken", block: "manha" }],
      ["ids", { answer: "not_taken", supplement_ids: [ID] }],
      ["completo", { answer: "taken", block: "manha", supplement_ids: [ID], date: "2026-12-14" }],
      ["resposta inválida", { answer: "sim", block: "manha" }],
      ["bloco inválido", { answer: "taken", block: "tarde" }],
      ["ids vazios", { answer: "taken", supplement_ids: [] }],
      ["id inválido", { answer: "taken", supplement_ids: ["x"] }],
      ["data inválida", { answer: "taken", block: "manha", date: "hoje" }],
      ["sem resposta", { block: "manha" }],
      ["campo extra", { answer: "taken", block: "manha", origin: "voz" }],
    ],
  ],
];

describe("esquemas anunciados vs casos de uso (suplementos)", () => {
  for (const [nome, useCase, anunciado, casos] of pares) {
    const { validate, json } = compilar(anunciado);
    describe(nome, () => {
      for (const [c, amostra] of casos) {
        it(`concordam: ${c}`, () => {
          expect(validate(amostra), c).toBe(useCase.safeParse(amostra).success);
        });
      }
      it("todos os campos têm descrição e a raiz é object", () => {
        expect(json["type"]).toBe("object");
        const props = json["properties"] as Record<string, { description?: string }>;
        for (const [k, v] of Object.entries(props))
          expect(v.description, `${nome}.${k}`).toBeTruthy();
        expect(Object.keys(props)).not.toContain("origin");
      });
    });
  }
});
