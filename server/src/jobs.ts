// Entrada do serviço jobs: o Railway corre-o de 15 em 15 minutos (UTC) e ele decide, pela hora
// de Europe/Lisbon, que tarefas correm. `close_day`, `daily_insight`, `read_documents` e `index_archive` correm a
// sério; as outras ainda só se registam como 'skipped'.
import { pathToFileURL } from "node:url";
import { loadConfig } from "./config.js";
import { createDb, type Db } from "./db/db.js";
import { closePool, getPool } from "./db/pool.js";
import { closeDayIntakes } from "./domain/intakes.js";
import {
  generateDailyInsight,
  failedUsage,
  insightExists,
  type InsightDeps,
} from "./domain/insight/generate.js";
import { hasOkJobRun, recordJobRun } from "./domain/jobs.js";
import { abandonStuckReads } from "./domain/reading/claim.js";
import { readPending, type ReaderDeps } from "./domain/reading/read-document.js";
import { indexArchive } from "./domain/rag/index-archive.js";
import { addDays, lisbonDay, lisbonParts } from "./domain/time.js";
import { createEmbedder } from "./embeddings/index.js";
import type { Embedder } from "./embeddings/embedder.js";
import { createLlmClient, insightModel, readModel } from "./llm/index.js";
import { priceFor } from "./llm/pricing.js";
import { assertStoreConfig, createOriginalStore } from "./store/index.js";
import { errorCode, log } from "./log.js";

// Uma leitura pode demorar até 8 min (timeout do LLM) e o cron é de 15 em 15: 14 min dão folga para
// terminar uma leitura sem o processo ser morto a meio e sem sobrepor a execução seguinte.
const TIMEOUT_GLOBAL_MS = 14 * 60 * 1000;
// Só se reclamam documentos novos com pelo menos isto de orçamento: uma leitura pode demorar 8 min
// e precisa de folga para gravar o resultado antes do limite global.
const ORCAMENTO_MIN_LEITURA_MS = 9 * 60 * 1000;
// A indexação do RAG pára quando falta menos do que isto: deixa folga para gravar e terminar.
const FOLGA_INDEXACAO_MS = 2 * 60 * 1000;
const JANELA_MIN = 15;

export type JobName =
  "backup" | "close_day" | "daily_insight" | "midday_sync" | "read_documents" | "index_archive";

const hm = (h: number, m: number): number => h * 60 + m;

/**
 * Tarefas devidas para o instante dado. Compara a janela de 15 minutos (hora de Lisboa) que
 * contém o instante com a hora de cada tarefa, para tolerar o atraso do cron do Railway.
 */
export function dueJobs(now: Date): JobName[] {
  const { minutos } = lisbonParts(now);
  const janela = Math.floor(minutos / JANELA_MIN) * JANELA_MIN;
  const devidas: JobName[] = [];
  if (janela === hm(3, 45)) devidas.push("backup");
  if (janela === hm(5, 0)) devidas.push("close_day");
  if (janela >= hm(6, 30) && janela <= hm(11, 0)) devidas.push("daily_insight");
  if (janela === hm(13, 0)) devidas.push("midday_sync");
  return devidas;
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
}

/** Tentativas falhadas por dia a partir das quais a frase do dia deixa de ser tentada (custo). */
const MAX_ERROS_INSIGHT = 3;

/** Uma só linha 'skipped'/'not_configured' por dia de Lisboa (senão seriam uma por janela). */
async function skipNotConfigured(db: Db, now: Date, job: JobName): Promise<JobOutcome> {
  const day = lisbonDay(now);
  const ja = await db.query(
    "select 1 from sistema.job_run where job = $1 and day = $2 and status = 'skipped' and error_code = 'not_configured' limit 1",
    [job, day],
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
        error_code: "not_configured",
      },
    );
  }
  log.info("job.finished", { job, result: "skipped", error_code: "not_configured" });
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

/** Corre as tarefas devidas. Idempotente por (tarefa, dia): com um 'ok' no dia, não repete. */
export async function runJobs(
  db: Db,
  now: Date = new Date(),
  deps?: JobDeps,
): Promise<JobOutcome[]> {
  const day = lisbonDay(now);
  const resultados: JobOutcome[] = [];
  // Um job diário que falha não impede os outros nem o read_documents na mesma janela.
  let primeiroErro: unknown;
  for (const job of dueJobs(now)) {
    try {
      if (await hasOkJobRun(db, job, day)) {
        log.info("job.finished", { job, result: "already_done" });
        resultados.push({ job, result: "already_done" });
        continue;
      }
      const inicio = Date.now();
      if (job === "close_day") {
        // "Sem resposta": o que ficou por responder ontem passa a no_answer.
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
          await closeDayIntakes(db, ctx, addDays(day, -1));
        } catch (erro) {
          await registar("error", errorCode(erro));
          throw erro;
        }
        await registar("ok");
        log.info("job.finished", { job, result: "ok" });
        resultados.push({ job, result: "ok" });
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

async function main(inicio: number): Promise<void> {
  const config = loadConfig();
  // Em staging e production a configuração do armazenamento é obrigatória: falha já, não em silêncio.
  if (config.NODE_ENV === "staging" || config.NODE_ENV === "production") assertStoreConfig(config);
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
  await runJobs(db, new Date(), {
    reader,
    insight,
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
  main(Date.now())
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
