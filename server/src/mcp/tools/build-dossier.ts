import { z } from "zod";
import { buildDossier } from "../../domain/dossier/build.js";
import { dossierInput, DOSSIER_SECTIONS } from "../../domain/dossier/data.js";
import { DOSSIER_LANGUAGES } from "../../domain/dossier/i18n.js";
import { defineWriteTool, toolNow } from "../registry.js";

export const buildDossierTool = defineWriteTool({
  name: "build_dossier",
  title: "Gerar dossiê para o médico",
  description:
    "Gera o PDF do dossiê para o médico (só tabelas de dados, cada valor com a origem, sem interpretação) " +
    "e devolve uma ligação válida 15 minutos (url, expires_at). Não altera nenhum dado clínico: só cria o PDF. " +
    "Antes, propor as secções com get_dossier_data (medication, supplements, labs, metrics, measurements) " +
    "e só chamar depois de o utilizador escolher as secções, o período e o médico. " +
    "A língua vem do pedido, senão do médico (doctor_id), senão pt. " +
    "Só incluir a ligação num email se o utilizador a pediu. Responde com message_pt.",
  phase: "v1",
  idempotentHint: false,
  // Só grava um derivado regenerável (derivados.dossier): pode ir para "Always allow" (ADR 0009, 1e).
  destructiveHint: false,
  inputSchema: dossierInput,
  outputSchema: z.object({
    dossier_id: z.string(),
    url: z.string(),
    expires_at: z.string(),
    language: z.enum(DOSSIER_LANGUAGES),
    from: z.string(),
    to: z.string(),
    sections: z.array(z.enum(DOSSIER_SECTIONS)),
    bytes: z.number(),
    message_pt: z.string(),
  }),
  handler: (input, deps) =>
    buildDossier(
      deps.db,
      { channel: "mcp", now: toolNow(deps) },
      { linkKey: deps.dossier?.linkKey, baseUrl: deps.dossier?.baseUrl },
      input,
    ),
});
