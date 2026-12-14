// Entrada do serviço jobs: o Railway corre-o de 15 em 15 minutos (UTC) e ele decide, pela hora
// de Europe/Lisbon, que tarefas correm. `close_day` já corre a sério; as outras ainda só se
// registam como 'skipped'.
import { pathToFileURL } from "node:url";
import { loadConfig } from "./config.js";
import { createDb, type Db } from "./db/db.js";
import { closePool, getPool } from "./db/pool.js";
import { closeDayIntakes } from "./domain/intakes.js";
import { hasOkJobRun, recordJobRun } from "./domain/jobs.js";
import { addDays, lisbonDay, lisbonParts } from "./domain/time.js";
import { errorCode, log } from "./log.js";

const TIMEOUT_GLOBAL_MS = 10 * 60 * 1000;
const JANELA_MIN = 15;

export type JobName = "backup" | "close_day" | "morning_window" | "midday_sync";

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
  if (janela >= hm(6, 30) && janela <= hm(11, 0)) devidas.push("morning_window");
  if (janela === hm(13, 0)) devidas.push("midday_sync");
  return devidas;
}

export interface JobOutcome {
  job: JobName;
  result: "ok" | "skipped" | "already_done";
}

/** Corre as tarefas devidas. Idempotente por (tarefa, dia): com um 'ok' no dia, não repete. */
export async function runJobs(db: Db, now: Date = new Date()): Promise<JobOutcome[]> {
  const day = lisbonDay(now);
  const resultados: JobOutcome[] = [];
  for (const job of dueJobs(now)) {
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
  }
  return resultados;
}

async function main(): Promise<void> {
  const config = loadConfig();
  await runJobs(createDb(getPool(config)));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  // O Railway não mata execuções presas e salta as seguintes: termina sempre, mesmo que fique preso.
  const limite = setTimeout(() => {
    log.error("jobs.failed", { error_code: "timeout" });
    process.exit(1);
  }, TIMEOUT_GLOBAL_MS);
  limite.unref();
  main()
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
