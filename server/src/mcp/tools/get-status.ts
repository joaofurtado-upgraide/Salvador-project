import { z } from "zod";
import { getStatus, getStatusInput } from "../../domain/status.js";
import { defineReadTool, toolNow } from "../registry.js";
import { parseOrDomainError } from "../validate.js";

const marca = z.object({
  connection: z.enum(["connected", "needs_relogin", "disconnected", "not_connected", "disabled"]),
  note: z.string().optional(),
  last_sync_at: z.string().nullable(),
  last_day_with_data: z.string().nullable(),
});

export const getStatusTool = defineReadTool({
  name: "get_status",
  title: "Estado do sistema",
  description:
    "Estado do sistema: ligação (connected, needs_relogin, disconnected, not_connected ou disabled), última sincronização e último dia com dados do Whoop e do Oura; " +
    "se uma ligação estiver em needs_relogin, avisa o utilizador de que é preciso voltar a ligar a marca (o operador corre oauth:connect); " +
    'se a Oura estiver em disabled, está desligada por configuração ("Oura desligada"): não sincroniza, mas os dados já guardados continuam a valer; ' +
    "último pedido dos Atalhos do iPhone e se estão parados (stale); " +
    "jobs_heartbeat: último batimento do cron das tarefas agendadas e se parou (stale: mais de 35 minutos sem batimento, ou nunca houve); documentos por ler, pendentes e com erro de leitura; " +
    "drive_inbox.restore_failed: originais no Drive que não se conseguiram repor depois de várias tentativas (avisa que o operador tem de ver a pasta Originais); " +
    "última execução de cada tarefa agendada. Usa quando houver dúvidas sobre dados em falta ou desatualizados.",
  phase: "v1",
  inputSchema: getStatusInput,
  outputSchema: z.object({
    whoop: marca,
    oura: marca,
    shortcuts: z.object({ last_seen_at: z.string().nullable(), stale: z.boolean() }),
    jobs_heartbeat: z.object({ last_seen_at: z.string().nullable(), stale: z.boolean() }),
    documents: z.object({ unread: z.number(), pending: z.number(), read_error: z.number() }),
    drive_inbox: z.object({ restore_failed: z.number() }),
    jobs: z.array(z.object({ job: z.string(), status: z.string(), started_at: z.string() })),
  }),
  handler: async (input, deps) =>
    getStatus(deps.db, parseOrDomainError(getStatusInput, input), toolNow(deps), {
      ouraEnabled: deps.ouraEnabled ?? true,
    }),
});
