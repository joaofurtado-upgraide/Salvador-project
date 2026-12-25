// Entrada do serviço jobs: o Railway corre-o de 15 em 15 minutos (UTC) e ele decide, pela hora
// de Europe/Lisbon, que tarefas correm. `backup`, `close_day`, `daily_insight`, `sync_wearables`,
// `drive_inbox`, `read_documents` e `index_archive` correm a sério; as outras ainda só se registam
// como 'skipped'.
import { pathToFileURL } from "node:url";
import { loadConfig, type Config } from "./config.js";
import { createDb, type Db } from "./db/db.js";
import { closePool, getPool } from "./db/pool.js";
import { closeDayIntakes } from "./domain/intakes.js";
import {
  generateDailyInsight,
  failedUsage,
  insightExists,
  type InsightDeps,
} from "./domain/insight/generate.js";
import { DomainError } from "./domain/errors.js";
import { hasOkJobRun, recordJobRun, touchJobsHeartbeat } from "./domain/jobs.js";
import { abandonStuckReads } from "./domain/reading/claim.js";
import { readPending, type ReaderDeps } from "./domain/reading/read-document.js";
import { indexArchive } from "./domain/rag/index-archive.js";
import { runDriveInbox, type DriveInboxDeps } from "./domain/drive-inbox.js";
import { addDays, lisbonDay, lisbonParts } from "./domain/time.js";
import { createEmbedder } from "./embeddings/index.js";
import type { Embedder } from "./embeddings/embedder.js";
import { createLlmClient, insightModel, readModel } from "./llm/index.js";
import { priceFor } from "./llm/pricing.js";
import { brandConfigured } from "./oauth/brands.js";
import { assertBackupConfig, backupJobDeps } from "./ops/backup-config.js";
import { runBackupNow, type BackupDeps } from "./ops/backup.js";
import { pingBackupHeartbeat } from "./ops/backup-ping.js";
import { assertStoreConfig, createDriveInbox, createOriginalStore } from "./store/index.js";
import { syncOuraWindow } from "./sync/oura-sync.js";
import { syncWhoopWindow, type WhoopSyncDeps } from "./sync/whoop-sync.js";
import { errorCode, log } from "./log.js";

// Uma leitura pode demorar até 8 min (timeout do LLM) e o cron é de 15 em 15: 14 min dão folga para
// terminar uma leitura sem o processo ser morto a meio e sem sobrepor a execução seguinte.
export const TIMEOUT_GLOBAL_MS = 14 * 60 * 1000;
// Só se reclamam documentos novos com pelo menos isto de orçamento: uma leitura pode demorar 8 min
// e precisa de folga para gravar o resultado antes do limite global.
const ORCAMENTO_MIN_LEITURA_MS = 9 * 60 * 1000;
/**
 * O sync_wearables pára quando faltam menos de 10 minutos para o fim: os 9 do read_documents/drive_inbox
 * mais 1 de margem. Assim uma API de marca em baixo não os deixa em 'waiting' em todas as janelas.
 */
const FOLGA_SYNC_MS = 10 * 60 * 1000;
/** Teto de cada espera (backoff ou Retry-After) dos clientes das marcas dentro do job. */
const ESPERA_MAX_SYNC_MS = 30 * 1000;
// A indexação do RAG pára quando falta menos do que isto: deixa folga para gravar e terminar.
const FOLGA_INDEXACAO_MS = 2 * 60 * 1000;
const JANELA_MIN = 15;

export type JobName =
  | "backup"
  | "close_day"
  | "daily_insight"
  | "sync_wearables"
  | "drive_inbox"
  | "read_documents"
  | "index_archive";

const hm = (h: number, m: number): number => h * 60 + m;

/**
 * Tarefas devidas para o instante dado. Compara a janela de 15 minutos (hora de Lisboa) que
 * contém o instante com a hora de cada tarefa, para tolerar o atraso do cron do Railway.
 * O backup e o fecho do dia continuam devidos até à tarefa seguinte (recuperação de uma janela
 * perdida ou falhada); o 'ok' do dia e o teto de erros impedem repetições.
 */
export function dueJobs(now: Date): JobName[] {
  const { minutos } = lisbonParts(now);
  const janela = Math.floor(minutos / JANELA_MIN) * JANELA_MIN;
  const devidas: JobName[] = [];
  if (janela >= hm(3, 30) && janela < hm(5, 0)) devidas.push("backup");
  if (janela >= hm(5, 0) && janela < hm(6, 30)) devidas.push("close_day");
  if (janela >= hm(6, 30) && janela <= hm(11, 0)) devidas.push("daily_insight");
  return devidas;
}

/** Janela da sincronização dos wearables: 05:00 fecha o dia, 06:30 a 11:00 apanha a noite, 13:00 o meio do dia. */
export type SyncSlot = "close" | "morning" | "midday";

export function syncSlot(now: Date): SyncSlot | null {
  const { minutos } = lisbonParts(now);
  const janela = Math.floor(minutos / JANELA_MIN) * JANELA_MIN;
  if (janela === hm(5, 0)) return "close";
  if (janela >= hm(6, 30) && janela <= hm(11, 0)) return "morning";
  if (janela === hm(13, 0)) return "midday";
  return null;
}

export interface JobOutcome {
  job: JobName;
  result: "ok" | "skipped" | "already_done" | "waiting";
}

export interface JobDeps {
  /** Leitor de documentos; null = sem chave da Anthropic ou sem armazenamento (job 'skipped'). */
  reader: ReaderDeps | null;
  /** Há chave da Anthropic mas a configuração do armazenamento falhou: regista job_run 'error'. */
  readerError?: "store_not_configured";
  /** Instante (ms desde 1970) em que o processo é morto; sem ele não há controlo de orçamento. */
  deadline?: number;
  /** Gerador da frase do dia; null/ausente = sem chave da Anthropic (job 'skipped'). */
  insight?: InsightDeps | null;
  /**
   * Indexação do RAG. Ausente = RAG desligado (o job nem corre nem deixa rasto); null = ligado mas
   * sem embedder utilizável (job 'skipped'/'not_configured').
   */
  rag?: { embedder: Embedder } | null;
  /**
   * Sincronização dos wearables. Ausente = desligada (o job nem corre nem deixa rasto); presente =
   * corre nas janelas de `syncSlot`, e uma marca sem credenciais fica 'skipped'/'not_configured'.
   */
  sync?: SyncJobDeps;
  /**
   * Pasta `Entrada` do Drive. Ausente ou null = o armazenamento não é o Drive (`ORIGINAL_STORE`
   * diferente de `drive`): não se aplica, por isso o job nem corre nem deixa rasto.
   */
  driveInbox?: Pick<DriveInboxDeps, "inbox" | "store"> | null;
  /** Backup diário (03:30). Ausente ou null = por configurar: 'skipped'/'not_configured' uma vez por dia. */
  backup?: BackupJobDeps | null;
}

export type BackupJobDeps = Omit<BackupDeps, "now"> & {
  /** Dead man's switch: GET a este URL (segredo) depois de um backup bem-sucedido. */
  heartbeatUrl?: string;
  /** `fetch` do ping; omissão: o global. */
  fetch?: typeof fetch;
};

export interface SyncJobDeps {
  config: Config;
  /** Cliente HTTP e relógio injetáveis (testes). */
  fetch?: typeof fetch;
  clock?: WhoopSyncDeps["clock"];
}

/** Tentativas falhadas por dia a partir das quais a frase do dia deixa de ser tentada (custo). */
const MAX_ERROS_INSIGHT = 3;
/** O mesmo teto para o backup e o fecho do dia, que repetem dentro da sua janela de recuperação. */
const MAX_ERROS_DIARIOS = 3;
/** Máximo de dias perdidos que o fecho do dia recupera (os que não tiveram 'ok' desde o último). */
const DIAS_FECHO = 7;

/**
 * Dias a fechar (do mais antigo para ontem). O close_day de um dia D fecha D-1; os dias depois do
 * último 'ok' ficaram por fechar. Sem nenhum 'ok' antes (instalação nova), só ontem: nunca se criam
 * 'no_answer' em dias em que o fecho nunca devia ter corrido.
 */
async function diasPorFechar(db: Db, day: string): Promise<string[]> {
  const r = await db.query<{ d: string | null }>(
    `select to_char(max(day), 'YYYY-MM-DD') as d from sistema.job_run
      where job = 'close_day' and status = 'ok' and day < $1`,
    [day],
  );
  const ultimo = r.rows[0]?.d ?? null;
  const limite = addDays(day, -DIAS_FECHO);
  let d = ultimo === null ? addDays(day, -1) : ultimo > limite ? ultimo : limite;
  const dias: string[] = [];
  for (; d < day; d = addDays(d, 1)) dias.push(d);
  return dias;
}

async function errosHoje(db: Db, job: JobName, day: string): Promise<number> {
  const r = await db.query<{ n: number }>(
    "select count(*)::int as n from sistema.job_run where job = $1 and day = $2 and status = 'error'",
    [job, day],
  );
  return r.rows[0]?.n ?? 0;
}

/** Uma só linha 'skipped' com este código por dia de Lisboa (senão seriam uma por janela). */
async function skipNotConfigured(
  db: Db,
  now: Date,
  job: JobName,
  code = "not_configured",
): Promise<JobOutcome> {
  const day = lisbonDay(now);
  const ja = await db.query(
    "select 1 from sistema.job_run where job = $1 and day = $2 and status = 'skipped' and error_code = $3 limit 1",
    [job, day, code],
  );
  if (!ja.rowCount) {
    await recordJobRun(
      db,
      { channel: "job", now },
      {
        job,
        day,
        status: "skipped",
        started_at: new Date().toISOString(),
        duration_ms: 0,
        error_code: code,
      },
    );
  }
  log.info("job.finished", { job, result: "skipped", error_code: code });
  return { job, result: "skipped" };
}

/** A última execução registada da tarefa já é um `error` com este código? */
async function ultimoErroIgual(db: Db, job: JobName, code: string): Promise<boolean> {
  const r = await db.query<{ status: string; error_code: string | null }>(
    `select status, error_code from sistema.job_run where job = $1
      order by started_at desc, id desc limit 1`,
    [job],
  );
  return r.rows[0]?.status === "error" && r.rows[0].error_code === code;
}

/** Resultado da sincronização de uma marca numa janela. */
type SyncBrandResult = "ok" | "already_done" | "skipped";

/**
 * Sincronização de uma marca. Ligação que não está `connected` (needs_relogin, not_connected,
 * disconnected) dá `skipped` com esse código, uma vez por dia, sem pedidos nem auditoria `rejected`.
 * Na janela da manhã pára quando o score principal da marca de hoje já chegou (Recovery da Whoop,
 * Readiness da Oura). Um `invalid_grant` durante a execução também acaba em `skipped`/`needs_relogin`.
 */
async function syncBrand(
  db: Db,
  now: Date,
  slot: SyncSlot,
  sync: SyncJobDeps,
  brand: "whoop" | "oura",
  deadline?: number,
): Promise<SyncBrandResult> {
  const job = "sync_wearables" as const;
  const day = lisbonDay(now);
  const ligacao = await db.query<{ status: string }>(
    "select status from sistema.connection where brand = $1",
    [brand],
  );
  const estado = ligacao.rows[0]?.status;
  if (estado !== "connected") {
    await skipNotConfigured(db, now, job, estado ?? "not_connected");
    return "skipped";
  }
  if (slot === "morning") {
    const [metric, fonte] =
      brand === "whoop" ? ["whoop_recovery", "whoop"] : ["oura_readiness", "oura"];
    const feito = await db.query(
      `select 1 from factos.daily_metric
        where day = $1 and metric = $2 and (source_values->>$3) is not null limit 1`,
      [day, metric, fonte],
    );
    if (feito.rowCount) {
      log.info("job.finished", { job, result: "already_done", brand });
      return "already_done";
    }
  }
  const deps = {
    db,
    config: sync.config,
    now: () => now,
    ...(sync.fetch ? { fetch: sync.fetch } : {}),
    ...(sync.clock ? { clock: sync.clock } : {}),
    maxEsperaMs: ESPERA_MAX_SYNC_MS,
    ...(deadline !== undefined ? { shouldStop: () => deadline - Date.now() < FOLGA_SYNC_MS } : {}),
  };
  try {
    if (brand === "whoop") await syncWhoopWindow(deps, { body: slot === "close" });
    else await syncOuraWindow(deps);
    return "ok";
  } catch (erro) {
    // A ligação passou a precisar de novo login durante a sincronização (invalid_grant no refresh).
    if (erro instanceof DomainError && erro.code === "INVALID_STATE") {
      await skipNotConfigured(db, now, job, "needs_relogin");
      return "skipped";
    }
    throw erro;
  }
}

/**
 * Sincronização dos wearables (D1). Recorrente: corre em todas as janelas de `syncSlot` e não fica
 * bloqueada por um 'ok' do dia; cada execução pede os últimos 3 dias, por isso repetir é idempotente e
 * recupera falhas. Corre a Whoop e a Oura, cada uma só se estiver configurada (a Oura também só com
 * `OURA_ENABLED=true`: desligada, o job nem lhe toca). Sem nenhuma marca configurada, uma linha
 * 'skipped'/'not_configured' por dia. Falha de uma marca não impede a outra; a linha de erro leva o
 * código da primeira falha e o erro sobe depois de as duas correrem.
 */
async function runSyncWearables(
  db: Db,
  now: Date,
  slot: SyncSlot,
  sync: SyncJobDeps,
  deadline?: number,
): Promise<JobOutcome> {
  const job = "sync_wearables" as const;
  const day = lisbonDay(now);
  const inicio = Date.now();
  const ctx = { channel: "job", now } as const;
  const registar = (status: "ok" | "error", error_code?: string) =>
    recordJobRun(db, ctx, {
      job,
      day,
      status,
      started_at: new Date(inicio).toISOString(),
      duration_ms: Date.now() - inicio,
      ...(error_code ? { error_code } : {}),
    });
  const marcas = (["whoop", "oura"] as const).filter((b) => brandConfigured(sync.config, b));
  if (marcas.length === 0) return skipNotConfigured(db, now, job);
  const semOrcamento = () => deadline !== undefined && deadline - Date.now() < FOLGA_SYNC_MS;
  const resultados: SyncBrandResult[] = [];
  let primeiroErro: unknown;
  let marcaComErro: string | undefined;
  let saltadas = 0;
  for (const marca of marcas) {
    if (semOrcamento()) {
      saltadas++;
      continue;
    }
    try {
      resultados.push(await syncBrand(db, now, slot, sync, marca, deadline));
    } catch (erro) {
      if (primeiroErro === undefined) {
        primeiroErro = erro;
        marcaComErro = marca;
      }
    }
  }
  if (primeiroErro !== undefined) {
    // O código leva a marca ("oura:forbidden"): o operador vê qual falha (e se desliga OURA_ENABLED).
    const codigo = `${marcaComErro}:${errorCode(primeiroErro)}`;
    // Um 401 persistente regista-se uma vez por mudança de estado, não em cada janela de 15 minutos.
    if (!codigo.endsWith(":unauthorized") || !(await ultimoErroIgual(db, job, codigo))) {
      await registar("error", codigo);
    }
    throw primeiroErro;
  }
  if (saltadas === marcas.length || (saltadas > 0 && resultados.length === 0)) {
    log.info("job.finished", { job, result: "waiting", error_code: "time_budget" });
    return { job, result: "waiting" };
  }
  if (resultados.includes("ok")) {
    await registar("ok");
    log.info("job.finished", { job, result: "ok", duration_ms: Date.now() - inicio });
    return { job, result: "ok" };
  }
  if (resultados.includes("already_done")) return { job, result: "already_done" };
  return { job, result: "skipped" };
}

/**
 * Frase do dia (06:30 a 11:00 de Lisboa, de 15 em 15 minutos). Idempotente pela existência da
 * linha de hoje em derivados.daily_insight. Só grava 'ok' depois de a frase estar gravada: uma
 * janela que espera pelos dados da noite não deixa 'ok' (nem nada), por isso a das 11:00 ainda
 * corre e gera com o que houver. Falhas ficam como 'error' e, após 3 no dia, deixa de tentar.
 */
async function runDailyInsight(
  db: Db,
  now: Date,
  insight: InsightDeps | null | undefined,
): Promise<JobOutcome> {
  const job = "daily_insight" as const;
  if (!insight) return skipNotConfigured(db, now, job);
  const day = lisbonDay(now);
  const inicio = Date.now();
  const ctx = { channel: "job", now } as const;
  const registar = (
    status: "ok" | "error" | "skipped",
    error_code?: string,
    details?: ReturnType<typeof failedUsage>,
  ) =>
    recordJobRun(db, ctx, {
      job,
      day,
      status,
      started_at: new Date(inicio).toISOString(),
      duration_ms: Date.now() - inicio,
      ...(error_code ? { error_code } : {}),
      ...(details ? { details } : {}),
    });
  if (await insightExists(db, day)) {
    await registar("ok"); // a frase já estava gravada (um 'ok' perdido): fecha o dia
    log.info("job.finished", { job, result: "already_done" });
    return { job, result: "already_done" };
  }
  const erros = await db.query<{ n: number }>(
    "select count(*)::int as n from sistema.job_run where job = $1 and day = $2 and status = 'error'",
    [job, day],
  );
  const final = lisbonParts(now).minutos >= hm(11, 0);
  // O limite de erros por dia não trava a janela das 11:00, a última tentativa do dia.
  if (!final && (erros.rows[0]?.n ?? 0) >= MAX_ERROS_INSIGHT) {
    log.warn("job.finished", { job, result: "skipped", error_code: "too_many_errors" });
    return { job, result: "skipped" };
  }
  try {
    const r = await generateDailyInsight(insight, now, { final });
    if (r.status === "generated" || r.status === "exists") {
      await registar("ok");
      log.info("job.finished", {
        job,
        result: "ok",
        cost_usd: r.status === "generated" ? r.cost_usd : null,
      });
      return { job, result: "ok" };
    }
    if (r.status === "no_data" && final) {
      await registar("skipped", "no_data");
      log.info("job.finished", { job, result: "skipped", error_code: "no_data" });
      return { job, result: "skipped" };
    }
    log.info("job.finished", {
      job,
      result: "waiting",
      count: r.status === "waiting" ? r.missing.length : 0,
    });
    return { job, result: "waiting" };
  } catch (erro) {
    await registar("error", errorCode(erro), failedUsage(erro));
    throw erro;
  }
}

/**
 * Backup diário. Sem configuração: uma linha 'skipped'/'not_configured' por dia. Com configuração,
 * 'ok' (que encerra o dia) ou 'error' com o código estável. Uma falha repete nas janelas seguintes
 * até às 05:00, no máximo 3 erros por dia; o alerta é a ausência de 'ok' (get_status mostra o último).
 */
async function runBackupJob(
  db: Db,
  now: Date,
  backup: BackupJobDeps | null | undefined,
): Promise<JobOutcome> {
  const job = "backup" as const;
  if (!backup) return skipNotConfigured(db, now, job);
  const day = lisbonDay(now);
  const inicio = Date.now();
  const ctx = { channel: "job", now } as const;
  const registar = (status: "ok" | "error", error_code?: string) =>
    recordJobRun(db, ctx, {
      job,
      day,
      status,
      started_at: new Date(inicio).toISOString(),
      duration_ms: Date.now() - inicio,
      ...(error_code ? { error_code } : {}),
    });
  try {
    const { heartbeatUrl, fetch: fetchPing, ...backupDeps } = backup;
    const r = await runBackupNow({ ...backupDeps, now });
    await registar("ok");
    log.info("job.finished", {
      job,
      result: "ok",
      size_bytes: r.size_bytes,
      duration_ms: r.duration_ms,
    });
    // Só depois de tudo gravado; o ping nunca lança, por isso nunca falha o backup.
    if (heartbeatUrl) await pingBackupHeartbeat(heartbeatUrl, fetchPing);
    return { job, result: "ok" };
  } catch (erro) {
    await registar("error", errorCode(erro));
    throw erro;
  }
}

/**
 * Pasta `Entrada` do Drive (INF-8): recorrente (todas as janelas, antes de read_documents, para os
 * ficheiros novos serem lidos na mesma janela). Janelas sem nada para fazer não deixam rasto. Com
 * `ORIGINAL_STORE` diferente de `drive` o job não se aplica (não há Drive): não corre nem regista, ao
 * contrário de um serviço que falta configurar. Ficheiros que falham ficam na `Entrada` e a janela
 * fica marcada com erro `inbox_file_failed`.
 */
async function runDriveInboxJob(
  db: Db,
  now: Date,
  driveInbox: Pick<DriveInboxDeps, "inbox" | "store">,
  deadline?: number,
): Promise<JobOutcome> {
  const job = "drive_inbox" as const;
  const day = lisbonDay(now);
  const inicio = Date.now();
  const ctx = { channel: "job", now } as const;
  const registar = (status: "ok" | "error", error_code?: string) =>
    recordJobRun(db, ctx, {
      job,
      day,
      status,
      started_at: new Date(inicio).toISOString(),
      duration_ms: Date.now() - inicio,
      ...(error_code ? { error_code } : {}),
    });
  try {
    // Os ficheiros que ficarem por tratar esperam pela janela seguinte; a leitura mantém o seu orçamento.
    const shouldStop = () =>
      deadline !== undefined && deadline - Date.now() < ORCAMENTO_MIN_LEITURA_MS;
    const r = await runDriveInbox({ ...driveInbox, db, ctx, shouldStop });
    if (r.status === "locked") {
      log.info("job.finished", { job, result: "waiting", error_code: "locked" });
      return { job, result: "waiting" };
    }
    const feito = r.ingested + r.duplicates + r.restored + r.missing;
    if (feito > 0) await registar("ok");
    if (r.failed > 0) await registar("error", "inbox_file_failed");
    // Reposição por falhar: a janela fica com erro (visível) mas a ingestão já correu.
    if (r.restoreFailed > 0) await registar("error", "restore_failed");
    log.info("job.finished", { job, result: "ok", count: feito + r.failed + r.restoreFailed });
  } catch (erro) {
    await registar("error", errorCode(erro));
    throw erro;
  }
  return { job, result: "ok" };
}

/**
 * Jobs recorrentes: correm em todas as janelas de 15 minutos e NÃO ficam bloqueados por um 'ok'
 * do dia (essa regra só vale para os jobs diários). Idempotência: o lease de cada documento.
 */
async function runReadDocuments(
  db: Db,
  now: Date,
  reader: ReaderDeps | null,
  opts: { readerError?: "store_not_configured"; deadline?: number } = {},
): Promise<JobOutcome> {
  const job = "read_documents" as const;
  const day = lisbonDay(now);
  const inicio = Date.now();
  const ctx = { channel: "job", now } as const;
  const registar = (status: "ok" | "error" | "skipped", error_code?: string) =>
    recordJobRun(db, ctx, {
      job,
      day,
      status,
      started_at: new Date(inicio).toISOString(),
      duration_ms: Date.now() - inicio,
      ...(error_code ? { error_code } : {}),
    });
  const umaVezPorDia = async (status: "skipped" | "error", code: string): Promise<void> => {
    const ja = await db.query(
      "select 1 from sistema.job_run where job = $1 and day = $2 and status = $3 and error_code = $4 limit 1",
      [job, day, status, code],
    );
    if (!ja.rowCount) await registar(status, code);
  };
  if (!reader) {
    if (opts.readerError) {
      // Há chave mas o armazenamento não está configurado: é um erro de operador, não um "ainda não".
      await umaVezPorDia("error", opts.readerError);
      log.error("job.finished", { job, result: "error", error_code: opts.readerError });
      return { job, result: "skipped" };
    }
    // Uma só linha por dia de Lisboa (senão seriam 96).
    await umaVezPorDia("skipped", "not_configured");
    log.info("job.finished", { job, result: "skipped", error_code: "not_configured" });
    return { job, result: "skipped" };
  }
  try {
    // Documentos que esgotaram as tentativas com o lease expirado deixam de ficar 'unread'.
    const abandonados = await abandonStuckReads(db, ctx);
    if (abandonados > 0) log.warn("job.reads_abandoned", { count: abandonados });
    if (opts.deadline !== undefined && opts.deadline - Date.now() < ORCAMENTO_MIN_LEITURA_MS) {
      // Pouco orçamento (os jobs diários gastaram o tempo): fica para a janela seguinte.
      log.info("job.finished", { job, result: "waiting", error_code: "time_budget" });
      return { job, result: "waiting" };
    }
    const r = await readPending({ ...reader, now: () => now });
    // Janelas sem nada para ler não deixam rasto (seriam 96 linhas por dia).
    if (r.claimed > 0) await registar("ok");
    log.info("job.finished", { job, result: "ok", count: r.claimed });
  } catch (erro) {
    await registar("error", errorCode(erro));
    throw erro;
  }
  return { job, result: "ok" };
}

/**
 * Indexação do arquivo para o RAG: recorrente (todas as janelas, depois de read_documents), sem
 * ser bloqueada por um 'ok' do dia. Idempotente e com advisory lock (ver indexArchive). Pára com
 * menos de 2 minutos de orçamento. Janelas sem nada para indexar não deixam rasto.
 */
async function runIndexArchive(
  db: Db,
  now: Date,
  rag: { embedder: Embedder } | null,
  deadline?: number,
): Promise<JobOutcome> {
  const job = "index_archive" as const;
  const day = lisbonDay(now);
  const inicio = Date.now();
  const ctx = { channel: "job", now } as const;
  const registar = (status: "ok" | "error" | "skipped", error_code?: string) =>
    recordJobRun(db, ctx, {
      job,
      day,
      status,
      started_at: new Date(inicio).toISOString(),
      duration_ms: Date.now() - inicio,
      ...(error_code ? { error_code } : {}),
    });
  // Sem embedder utilizável (configuração ou sonda falhada): uma linha por dia.
  const naoConfigurado = async (motivo?: string): Promise<JobOutcome> => {
    const ja = await db.query(
      "select 1 from sistema.job_run where job = $1 and day = $2 and status = 'skipped' and error_code = 'not_configured' limit 1",
      [job, day],
    );
    if (!ja.rowCount) await registar("skipped", "not_configured");
    log.info("job.finished", {
      job,
      result: "skipped",
      error_code: motivo ?? "not_configured",
    });
    return { job, result: "skipped" };
  };
  if (!rag) return naoConfigurado();
  const semOrcamento = () => deadline !== undefined && deadline - Date.now() < FOLGA_INDEXACAO_MS;
  if (semOrcamento()) {
    log.info("job.finished", { job, result: "waiting", error_code: "time_budget" });
    return { job, result: "waiting" };
  }
  try {
    const r = await indexArchive({ db, embedder: rag.embedder, ctx, shouldStop: semOrcamento });
    if (r.status === "locked") {
      log.info("job.finished", { job, result: "waiting", error_code: "locked" });
      return { job, result: "waiting" };
    }
    if (r.status === "unavailable") return await naoConfigurado(r.error_code);
    if (r.chunks > 0) await registar("ok");
    // Textos que falharam ficam registados em archive_chunk_failure; a janela fica marcada com erro.
    if (r.failed > 0) {
      await registar("error", "index_text_failed");
      log.warn("job.index_failed", { job, count: r.failed });
    }
    log.info("job.finished", {
      job,
      result: "ok",
      count: r.chunks,
      model: rag.embedder.model,
      duration_ms: Date.now() - inicio,
    });
  } catch (erro) {
    await registar("error", errorCode(erro));
    throw erro;
  }
  return { job, result: "ok" };
}

/**
 * Corre as tarefas devidas. Os jobs diários (close_day, backup, daily_insight, ...) são idempotentes
 * por (tarefa, dia): com um 'ok' no dia, não repetem. Os recorrentes (sync_wearables, drive_inbox,
 * read_documents, index_archive) correm em todas as janelas e são idempotentes pelo seu conteúdo.
 */
export async function runJobs(
  db: Db,
  now: Date = new Date(),
  deps?: JobDeps,
): Promise<JobOutcome[]> {
  const day = lisbonDay(now);
  const resultados: JobOutcome[] = [];
  // Sinal de vida do cron: primeiro de tudo, mesmo sem nada devido. Se falhar, só se regista.
  try {
    await touchJobsHeartbeat(db, { channel: "job", now }, now);
  } catch (erro) {
    log.warn("jobs.heartbeat_failed", { error_code: errorCode(erro) });
  }
  // Um job diário que falha não impede os outros nem o read_documents na mesma janela.
  let primeiroErro: unknown;
  // A sincronização corre primeiro: a frase do dia da mesma janela já usa os dados que ela traz.
  const slot = deps?.sync ? syncSlot(now) : null;
  if (deps?.sync && slot) {
    try {
      resultados.push(await runSyncWearables(db, now, slot, deps.sync, deps.deadline));
    } catch (erro) {
      primeiroErro ??= erro;
      log.error("job.failed", { job: "sync_wearables", error_code: errorCode(erro) });
    }
  }
  for (const job of dueJobs(now)) {
    try {
      if (await hasOkJobRun(db, job, day)) {
        log.info("job.finished", { job, result: "already_done" });
        resultados.push({ job, result: "already_done" });
        continue;
      }
      if (
        (job === "backup" || job === "close_day") &&
        (await errosHoje(db, job, day)) >= MAX_ERROS_DIARIOS
      ) {
        log.warn("job.finished", { job, result: "skipped", error_code: "too_many_errors" });
        resultados.push({ job, result: "skipped" });
        continue;
      }
      const inicio = Date.now();
      if (job === "close_day") {
        // "Sem resposta": o que ficou por responder até ontem passa a no_answer.
        const ctx = { channel: "job", now } as const;
        const registar = (status: "ok" | "error", error_code?: string) =>
          recordJobRun(db, ctx, {
            job,
            day,
            status,
            started_at: new Date(inicio).toISOString(),
            duration_ms: Date.now() - inicio,
            ...(error_code ? { error_code } : {}),
          });
        try {
          for (const d of await diasPorFechar(db, day)) await closeDayIntakes(db, ctx, d);
        } catch (erro) {
          await registar("error", errorCode(erro));
          throw erro;
        }
        await registar("ok");
        log.info("job.finished", { job, result: "ok" });
        resultados.push({ job, result: "ok" });
        continue;
      }
      if (job === "backup") {
        resultados.push(await runBackupJob(db, now, deps?.backup));
        continue;
      }
      if (job === "daily_insight") {
        resultados.push(await runDailyInsight(db, now, deps?.insight));
        continue;
      }
      // Ainda não há lógica por trás das tarefas: fica registado que foram saltadas. Repetir linhas
      // 'skipped' em cada janela é intencional: só um 'ok' encerra o dia, até lá volta a tentar.
      await recordJobRun(
        db,
        { channel: "job", now },
        {
          job,
          day,
          status: "skipped",
          started_at: new Date(inicio).toISOString(),
          duration_ms: Date.now() - inicio,
          error_code: "not_implemented",
        },
      );
      log.info("job.finished", { job, result: "skipped", error_code: "not_implemented" });
      resultados.push({ job, result: "skipped" });
    } catch (erro) {
      primeiroErro ??= erro;
      log.error("job.failed", { job, error_code: errorCode(erro) });
    }
  }
  if (deps?.driveInbox) {
    try {
      resultados.push(await runDriveInboxJob(db, now, deps.driveInbox, deps.deadline));
    } catch (erro) {
      primeiroErro ??= erro;
      log.error("job.failed", { job: "drive_inbox", error_code: errorCode(erro) });
    }
  }
  if (deps) {
    try {
      resultados.push(
        await runReadDocuments(db, now, deps.reader, {
          ...(deps.readerError ? { readerError: deps.readerError } : {}),
          ...(deps.deadline !== undefined ? { deadline: deps.deadline } : {}),
        }),
      );
    } catch (erro) {
      primeiroErro ??= erro;
    }
  }
  if (deps && deps.rag !== undefined) {
    try {
      resultados.push(await runIndexArchive(db, now, deps.rag, deps.deadline));
    } catch (erro) {
      primeiroErro ??= erro;
    }
  }
  if (primeiroErro !== undefined) throw primeiroErro;
  return resultados;
}

export async function runJobsOnce(inicio: number): Promise<void> {
  const config = loadConfig();
  // Em staging e production a configuração do armazenamento é obrigatória: falha já, não em silêncio.
  if (config.NODE_ENV === "staging" || config.NODE_ENV === "production") assertStoreConfig(config);
  // Em production o jobs não arranca sem backups; em staging corre sem eles (skipped/not_configured).
  assertBackupConfig(config);
  const backup = backupJobDeps(config);
  const db = createDb(getPool(config));
  const llm = createLlmClient(config);
  let reader: ReaderDeps | null = null;
  let readerError: JobDeps["readerError"];
  if (llm) {
    try {
      reader = { db, store: createOriginalStore(config), llm, model: readModel(config) };
    } catch {
      readerError = "store_not_configured"; // chave presente mas sem armazenamento: não ler, mas registar
    }
  }
  const modelo = insightModel(config);
  const insight: InsightDeps | null = llm
    ? { db, llm, model: modelo, price: priceFor(modelo, config) }
    : null;
  // RAG desligado (omissão): o job não corre. Ligado mas com o driver inutilizável: not_configured.
  let rag: JobDeps["rag"];
  if (config.RAG_ENABLED) {
    try {
      rag = { embedder: createEmbedder(config) };
    } catch {
      rag = null;
    }
  }
  const driveInbox = createDriveInbox(config);
  await runJobs(db, new Date(), {
    reader,
    ...(driveInbox
      ? { driveInbox: { inbox: driveInbox, store: createOriginalStore(config) } }
      : {}),
    insight,
    sync: { config },
    backup,
    ...(rag !== undefined ? { rag } : {}),
    deadline: inicio + TIMEOUT_GLOBAL_MS,
    ...(readerError ? { readerError } : {}),
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  // O Railway não mata execuções presas e salta as seguintes: termina sempre, mesmo que fique preso.
  const limite = setTimeout(() => {
    log.error("jobs.failed", { error_code: "timeout" });
    process.exit(1);
  }, TIMEOUT_GLOBAL_MS);
  limite.unref();
  runJobsOnce(Date.now())
    .then(() => closePool())
    .then(() => process.exit(0))
    .catch(async (erro: unknown) => {
      log.error("jobs.failed", {
        error_code: errorCode(erro),
      });
      await closePool().catch(() => undefined);
      process.exit(1);
    });
}
