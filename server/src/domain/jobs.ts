// Registo das execuções do serviço jobs (sistema.job_run).

import { z } from "zod";
import type { Db } from "../db/db.js";
import { runWrite } from "./audit.js";
import type { Ctx } from "./types.js";

export const jobRunInput = z.strictObject({
  job: z.string().regex(/^[a-z_]+$/),
  day: z.iso.date(),
  status: z.enum(["running", "ok", "error", "skipped"]),
  started_at: z.iso.datetime(),
  duration_ms: z.number().int().min(0),
  error_code: z.string().max(100).optional(),
  /** Só números (tokens, custo): nunca texto nem dados de saúde. */
  details: z
    .strictObject({
      input_tokens: z.number().int().min(0),
      output_tokens: z.number().int().min(0),
      cost_usd: z.number().min(0).nullable(),
    })
    .optional(),
});

/** Regista uma execução já terminada. */
export function recordJobRun(db: Db, ctx: Ctx, input: z.input<typeof jobRunInput>): Promise<void> {
  return runWrite(
    db,
    ctx,
    {
      action: "record_job_run",
      entity: "job_run",
      schema: jobRunInput,
      async run(tx, i) {
        await tx.query(
          `insert into sistema.job_run (job, day, status, started_at, finished_at, duration_ms, error_code, details)
           values ($1, $2, $3, $4, now(), $5, $6, $7::jsonb)`,
          [
            i.job,
            i.day,
            i.status,
            i.started_at,
            i.duration_ms,
            i.error_code ?? null,
            i.details ? JSON.stringify(i.details) : null,
          ],
        );
        return {
          result: undefined,
          entityId: null,
          fields: ["job", "day", "status", "started_at", "duration_ms", "error_code", "details"],
        };
      },
    },
    input,
  );
}

/** Já há uma execução com sucesso desta tarefa neste dia (hora de Lisboa)? */
export async function hasOkJobRun(db: Db, job: string, day: string): Promise<boolean> {
  const r = await db.query(
    "select 1 from sistema.job_run where job = $1 and day = $2 and status = 'ok' limit 1",
    [job, day],
  );
  return (r.rowCount ?? 0) > 0;
}

/** Batimento do serviço jobs: cada execução do cron grava-o, mesmo sem nada para fazer. */
export function touchJobsHeartbeat(db: Db, ctx: Ctx, at: Date): Promise<void> {
  return runWrite(
    db,
    ctx,
    {
      action: "touch_jobs_heartbeat",
      entity: "client_heartbeat",
      // O cron bate de 15 em 15 minutos (~96 linhas por dia): o batimento é o próprio registo.
      skipOkAudit: true,
      schema: z.strictObject({ at: z.date() }),
      async run(tx, i) {
        await tx.query(
          `insert into sistema.client_heartbeat (client, last_seen_at) values ('jobs', $1)
           on conflict (client) do update set last_seen_at = excluded.last_seen_at`,
          [i.at],
        );
        return { result: undefined, entityId: "jobs", fields: ["client", "last_seen_at"] };
      },
    },
    { at },
  );
}
