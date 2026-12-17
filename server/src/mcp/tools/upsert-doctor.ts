import { z } from "zod";
import { upsertDoctor, upsertDoctorInput } from "../../domain/doctors.js";
import { defineWriteTool } from "../registry.js";

export const upsertDoctorTool = defineWriteTool({
  name: "upsert_doctor",
  title: "Guardar médico",
  description:
    "Guarda um médico (nome, especialidade, língua pt/en/es/fr, email, clínica). O mesmo nome com a mesma " +
    "especialidade (sem contar acentos nem maiúsculas) atualiza o médico existente em vez de criar outro; " +
    "para corrigir um já guardado, passar o id de get_profile. Os campos omitidos ficam como estão. " +
    "Nada é apagado. Só chamar depois de o utilizador confirmar o que vai ser gravado. " +
    "Responde com summary_pt: ler essa frase ao utilizador.",
  phase: "v1",
  idempotentHint: true,
  inputSchema: upsertDoctorInput,
  outputSchema: z.object({
    id: z.string(),
    created: z.boolean(),
    changed: z.boolean(),
    changed_fields: z.array(z.string()),
    doctor: z.object({
      id: z.string(),
      name: z.string(),
      specialty: z.string().nullable(),
      language: z.string().nullable(),
      email: z.string().nullable(),
      clinic: z.string().nullable(),
    }),
    summary_pt: z.string(),
  }),
  handler: (input, { db }) => upsertDoctor(db, { channel: "mcp" }, input),
});
