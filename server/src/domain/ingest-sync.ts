// Ingestão de dados das marcas (arquivo.raw_sync, factos.daily_metric, factos.workout).
// Escrita em lote, por caso de uso, com auditoria só dos nomes dos campos. Usado pelo seed
// (canal 'seed') e, mais tarde, pelo normalizador e pelo job de sincronização.

import { z } from "zod";
import type { Db } from "../db/db.js";
import { runWrite } from "./audit.js";
import type { Ctx } from "./types.js";

const instante = z.iso.datetime({ offset: true });

export const rawPageInput = z.strictObject({
  source: z.enum(["whoop", "oura"]),
  endpoint: z.string().min(1),
  range_from: instante,
  range_to: instante,
  fetched_at: instante,
  payload: z.unknown(),
});
export type RawPageInput = z.input<typeof rawPageInput>;

/** Acrescenta páginas ao arquivo, tal como vieram. Devolve os ids pela mesma ordem. */
export function ingestRawSync(db: Db, ctx: Ctx, pages: RawPageInput[]): Promise<number[]> {
  return runWrite(
    db,
    ctx,
    {
      action: "ingest_raw_sync",
      entity: "raw_sync",
      schema: z.array(rawPageInput),
      async run(tx, input) {
        const ids: number[] = [];
        for (const p of input) {
          const r = await tx.query<{ id: string }>(
            `insert into arquivo.raw_sync (source, endpoint, range_from, range_to, payload, fetched_at)
             values ($1, $2, $3, $4, $5::jsonb, $6) returning id`,
            [
              p.source,
              p.endpoint,
              p.range_from,
              p.range_to,
              JSON.stringify(p.payload),
              p.fetched_at,
            ],
          );
          ids.push(Number((r.rows[0] as { id: string }).id));
        }
        return {
          result: ids,
          entityId: null,
          fields: ["source", "endpoint", "range_from", "range_to", "payload", "fetched_at"],
        };
      },
    },
    pages,
  );
}

const valorMarca = z.number().finite().nullable();

export const dailyMetricInput = z.strictObject({
  day: z.iso.date(),
  metric: z.string().min(1),
  value: z.number().finite(),
  unit: z.string().min(1),
  source_used: z.enum(["whoop", "oura", "average"]),
  source_values: z.strictObject({ whoop: valorMarca, oura: valorMarca }),
  divergent: z.boolean(),
  raw_sync_ids: z.array(z.number().int()),
});
export type DailyMetricInput = z.input<typeof dailyMetricInput>;

/** Grava (ou substitui) as métricas diárias: repetir não duplica (unique day, metric). */
export function upsertDailyMetrics(db: Db, ctx: Ctx, rows: DailyMetricInput[]): Promise<number> {
  return runWrite(
    db,
    ctx,
    {
      action: "upsert_daily_metrics",
      entity: "daily_metric",
      schema: z.array(dailyMetricInput),
      async run(tx, input) {
        if (input.length > 0) {
          await tx.query(
            `insert into factos.daily_metric
               (day, metric, value, unit, source_used, source_values, divergent, origin, raw_sync_ids)
             select x.day, x.metric, x.value, x.unit, x.source_used, x.source_values, x.divergent,
                    x.source_used, array(select jsonb_array_elements_text(x.raw_sync_ids)::bigint)
               from jsonb_to_recordset($1::jsonb) as x(
                      day date, metric text, value numeric, unit text, source_used text,
                      source_values jsonb, divergent boolean, raw_sync_ids jsonb)
             on conflict (day, metric) do update
               set value = excluded.value, unit = excluded.unit, source_used = excluded.source_used,
                   source_values = excluded.source_values, divergent = excluded.divergent,
                   origin = excluded.origin, raw_sync_ids = excluded.raw_sync_ids`,
            [JSON.stringify(input)],
          );
        }
        return {
          result: input.length,
          entityId: null,
          fields: [
            "day",
            "metric",
            "value",
            "unit",
            "source_used",
            "source_values",
            "divergent",
            "origin",
            "raw_sync_ids",
          ],
        };
      },
    },
    rows,
  );
}

export const workoutInput = z.strictObject({
  external_id: z.string().min(1),
  started_at: instante,
  ended_at: instante,
  sport: z.string().nullable(),
  strain: z.number().finite().nullable(),
  avg_hr: z.number().int().nullable(),
  max_hr: z.number().int().nullable(),
  kcal: z.number().finite().nullable(),
  raw_sync_id: z.number().int().nullable(),
});
export type WorkoutInput = z.input<typeof workoutInput>;

/** Treinos de uma marca (omissão: Whoop), por identificador da marca (repetir não duplica). */
export function upsertWorkouts(
  db: Db,
  ctx: Ctx,
  rows: WorkoutInput[],
  source: "whoop" | "oura" = "whoop",
): Promise<number> {
  return runWrite(
    db,
    ctx,
    {
      action: "upsert_workouts",
      entity: "workout",
      schema: z.array(workoutInput),
      async run(tx, input) {
        if (input.length > 0) {
          await tx.query(
            `insert into factos.workout
               (source, external_id, started_at, ended_at, sport, strain, avg_hr, max_hr, kcal, raw_sync_id)
             select $2::text, x.external_id, x.started_at, x.ended_at, x.sport, x.strain, x.avg_hr,
                    x.max_hr, x.kcal, x.raw_sync_id
               from jsonb_to_recordset($1::jsonb) as x(
                      external_id text, started_at timestamptz, ended_at timestamptz, sport text,
                      strain numeric, avg_hr int, max_hr int, kcal numeric, raw_sync_id bigint)
             on conflict (external_id) do update
               set started_at = excluded.started_at, ended_at = excluded.ended_at,
                   sport = excluded.sport, strain = excluded.strain, avg_hr = excluded.avg_hr,
                   max_hr = excluded.max_hr, kcal = excluded.kcal, raw_sync_id = excluded.raw_sync_id`,
            [JSON.stringify(input), source],
          );
        }
        return {
          result: input.length,
          entityId: null,
          fields: [
            "source",
            "external_id",
            "started_at",
            "ended_at",
            "sport",
            "strain",
            "avg_hr",
            "max_hr",
            "kcal",
            "raw_sync_id",
          ],
        };
      },
    },
    rows,
  );
}
