import { z } from "zod";
import { getProfile, getProfileInput } from "../../domain/profile-read.js";
import { defineReadTool, toolNow } from "../registry.js";
import { parseOrDomainError } from "../validate.js";

const medicacao = z.object({
  id: z.string(),
  name: z.string(),
  dose: z.string().nullable(),
  schedule: z.string().nullable(),
  started_on: z.string().nullable(),
  stopped_on: z.string().nullable(),
});

export const getProfileTool = defineReadTool({
  name: "get_profile",
  title: "Perfil",
  description:
    "Perfil do utilizador (idade calculada, sexo, altura, peso, historial e objetivos), medicação ativa " +
    "(com include_stopped, também a parada) e médicos (id, nome, especialidade, língua, email, clínica).",
  phase: "demo",
  inputSchema: getProfileInput,
  outputSchema: z.object({
    profile: z
      .object({
        age: z.number().nullable(),
        sex: z.string().nullable(),
        height_cm: z.number().nullable(),
        weight_kg: z.number().nullable(),
        history: z.string().nullable(),
        goals: z.string().nullable(),
        updated_at: z.string(),
      })
      .nullable(),
    medication: z.array(medicacao),
    stopped: z.array(medicacao).optional(),
    doctors: z.array(
      z.object({
        id: z.string(),
        name: z.string(),
        specialty: z.string().nullable(),
        language: z.string().nullable(),
        email: z.string().nullable(),
        clinic: z.string().nullable(),
      }),
    ),
  }),
  handler: async (input, deps) =>
    getProfile(deps.db, parseOrDomainError(getProfileInput, input), toolNow(deps)),
});
