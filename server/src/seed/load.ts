// Carrega um conjunto gerado na base, só através dos casos de uso (canal 'seed').

import type { Db } from "../db/db.js";
import { OperatorError } from "../domain/errors.js";
import { confirmDocument, registerExtraction } from "../domain/documents.js";
import {
  addMedications,
  ingestDocument,
  ingestDoctors,
  ingestIntakes,
  ingestSupplements,
  linkDocumentContext,
  setProfile,
} from "../domain/ingest-brain.js";
import { ingestRawSync, upsertDailyMetrics, upsertWorkouts } from "../domain/ingest-sync.js";
import { recordMeasurement } from "../domain/measurements.js";
import { saveNote } from "../domain/notes.js";
import { getSeedState, recordSeedRun } from "../domain/seed-run.js";
import type { Ctx } from "../domain/types.js";
import type { GeneratedData } from "./generate.js";

export type LoadResult =
  { status: "already" } | { status: "loaded"; counts: Record<string, number> };

const ORIGEM = "seed";
/** Chave do trancador consultivo da carga do seed ("hhseed" em ASCII). */
const LOCK_KEY = 0x68687365;

function resolver(ids: Map<string, number>, chaves: string[]): number[] {
  return chaves.map((k) => {
    const id = ids.get(k);
    if (id === undefined) throw new OperatorError(`Página de arquivo em falta: ${k}`);
    return id;
  });
}

/**
 * Idempotente: se (seed, versão do gerador) já foi carregado, não faz nada, seja qual for a
 * âncora (só conta numa carga nova; assim o arranque da api no staging não falha ao mudar o dia). Recusa misturar com
 * outro conjunto ou com dados que não vêm do gerador. O seed_run é gravado no fim, por isso
 * uma falha a meio deixa a base por limpar (o arquivo só acrescenta): recriar a base de staging.
 */
export async function loadSeed(db: Db, data: GeneratedData, now?: Date): Promise<LoadResult> {
  // Uma transação dedicada só segura o trancador (consultivo) durante toda a carga: duas
  // execuções em simultâneo não passam as duas a verificação. O trabalho usa ligações próprias.
  return db.transaction(async (tx) => {
    const r = await tx.query<{ ok: boolean }>("select pg_try_advisory_xact_lock($1) as ok", [
      LOCK_KEY,
    ]);
    if (r.rows[0]?.ok !== true) {
      throw new OperatorError("Já há uma carga do seed a correr nesta base. Espera que termine.");
    }
    return carregar(db, data, now);
  });
}

/** Código estável do erro "a base tem dados de outro conjunto do gerador" (o arranque do staging tolera-o). */
export const OTHER_DATASET = "other_dataset";

async function carregar(db: Db, data: GeneratedData, now?: Date): Promise<LoadResult> {
  const estado = await getSeedState(db);
  const igual = estado.runs.some(
    (r) => r.seed === data.seed && r.generator_version === data.generator_version,
  );
  if (igual) return { status: "already" };
  if (estado.runs.length > 0) {
    throw new OperatorError(
      "A base já tem dados de outro conjunto do gerador (outro seed ou outra versão do gerador). Não os misturo: usa uma base de staging nova.",
      { code: OTHER_DATASET },
    );
  }
  if (estado.hasData && estado.hasSeedAudit) {
    throw new OperatorError(
      "Carga anterior incompleta: a base tem dados do gerador mas nenhuma carga terminada. Recriar a base de staging.",
    );
  }
  if (estado.hasData) {
    throw new OperatorError(
      "A base já tem dados que não vêm do gerador. O seed só corre numa base de staging vazia.",
    );
  }

  const ctx: Ctx = { channel: "seed", ...(now ? { now } : {}) };
  const counts: Record<string, number> = {};

  const doctorIds = await ingestDoctors(
    db,
    ctx,
    data.doctors.map((d) => ({ name: d.name, specialty: d.specialty, language: d.language })),
  );
  const doctor = new Map(data.doctors.map((d, i) => [d.key, doctorIds[i] as string]));
  counts["doctor"] = doctorIds.length;

  await setProfile(db, ctx, { ...data.profile, origin: ORIGEM });
  counts["medication"] = await addMedications(
    db,
    ctx,
    data.medication.map((m) => ({ ...m, dose: m.dose, origin: ORIGEM })),
  );

  const paginaIds = await ingestRawSync(
    db,
    ctx,
    data.raw_pages.map((p) => ({
      source: p.source,
      endpoint: p.endpoint,
      range_from: p.range_from,
      range_to: p.range_to,
      fetched_at: p.fetched_at,
      payload: p.payload,
    })),
  );
  const rawId = new Map(data.raw_pages.map((p, i) => [p.key, paginaIds[i] as number]));
  counts["raw_sync"] = paginaIds.length;

  counts["daily_metric"] = await upsertDailyMetrics(
    db,
    ctx,
    data.metrics.map(({ raw_keys, ...m }) => ({ ...m, raw_sync_ids: resolver(rawId, raw_keys) })),
  );
  counts["workout"] = await upsertWorkouts(
    db,
    ctx,
    data.workouts.map((w) => ({
      external_id: w.external_id,
      started_at: w.started_at,
      ended_at: w.ended_at,
      sport: w.sport,
      strain: w.strain,
      avg_hr: w.avg_hr,
      max_hr: w.max_hr,
      kcal: w.kcal,
      raw_sync_id: resolver(rawId, [w.raw_key])[0] as number,
    })),
  );

  const supIds = await ingestSupplements(
    db,
    ctx,
    data.supplements.map((s) => ({
      name: s.name,
      reason: s.reason,
      started_on: s.started_on,
      origin: ORIGEM,
      versions: s.versions,
      changes: s.changes,
    })),
  );
  const supId = new Map(data.supplements.map((s, i) => [s.key, supIds[i] as string]));
  counts["supplement"] = supIds.length;
  counts["intake"] = await ingestIntakes(
    db,
    ctx,
    data.intakes.map(({ supplement_key, ...i }) => ({
      ...i,
      supplement_id: supId.get(supplement_key) as string,
    })),
  );

  for (const m of data.measurements) {
    await recordMeasurement(db, ctx, { ...m, origin: m.origin });
  }
  counts["measurement"] = data.measurements.length;
  for (const n of data.notes) {
    await saveNote(db, ctx, {
      text: n.text,
      topic: n.topic,
      ...(n.doctor_key ? { doctor_id: doctor.get(n.doctor_key) } : {}),
    });
  }
  counts["note"] = data.notes.length;

  for (const d of data.documents) {
    const id = await ingestDocument(db, ctx, {
      sha256: d.sha256,
      storage_driver: "seed",
      filename: d.filename,
      mime_type: d.mime_type,
      size_bytes: d.size_bytes,
      origin: "seed",
      received_at: d.received_at,
      archive_text: d.archive_text,
    });
    await registerExtraction(db, ctx, {
      document_id: id,
      model: "seed",
      prompt_version: "seed-1",
      raw: d.extraction,
    });
    await confirmDocument(db, { ...ctx, now: new Date(d.received_at) }, id);
    if (d.doctor_key || d.specialty) {
      await linkDocumentContext(db, ctx, {
        document_id: id,
        doctor_id: d.doctor_key ? (doctor.get(d.doctor_key) ?? null) : null,
        specialty: d.specialty,
      });
    }
  }
  counts["document"] = data.documents.length;

  await recordSeedRun(db, ctx, {
    seed: data.seed,
    anchor_date: data.anchor_date,
    generator_version: data.generator_version,
  });
  return { status: "loaded", counts };
}
