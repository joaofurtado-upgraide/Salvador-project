import { z } from "zod";
import { updateProfile, updateProfileInput } from "../../domain/profile.js";
import { defineWriteTool, toolNow } from "../registry.js";

export const updateProfileTool = defineWriteTool({
  name: "update_profile",
  title: "Atualizar perfil",
  description:
    "Atualiza o perfil (data de nascimento, sexo, altura, peso, historial, objetivos) e a medicação: " +
    "medication_add acrescenta, medication_stop pára (com o id de get_profile); nada é apagado. " +
    "Só chamar depois de o utilizador confirmar o que vai ser gravado. " +
    "Se nada mudar, não grava (changed: false). Responde com summary_pt: ler essa frase ao utilizador.",
  phase: "v1",
  idempotentHint: true,
  inputSchema: updateProfileInput,
  outputSchema: z.object({
    changed: z.boolean(),
    changed_fields: z.array(z.string()),
    medication_added: z.array(
      z.object({ id: z.string(), name: z.string(), dose: z.string(), schedule: z.string() }),
    ),
    medication_stopped: z.array(
      z.object({ id: z.string(), name: z.string(), stopped_on: z.string() }),
    ),
    summary_pt: z.string(),
  }),
  handler: (input, deps) => updateProfile(deps.db, { channel: "mcp", now: toolNow(deps) }, input),
});
