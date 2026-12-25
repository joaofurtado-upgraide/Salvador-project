// Gerador determinístico de dados fictícios (INF-4). Puro: o mesmo seed e âncora dão sempre
// o mesmo resultado. Nunca usa Math.random nem o relógio.

import { addDays } from "./dates.js";
import { buildDocuments, type SeedDocument } from "./labs.js";
import { normalizeMetrics, type MetricRow } from "./normalize.js";
import { buildOura, type OuraDay } from "./oura.js";
import { buildRawPages, type RawPage } from "./pages.js";
import { createRng } from "./rng.js";
import {
  buildDoctors,
  buildIntakes,
  buildMeasurements,
  buildMedication,
  buildNotes,
  buildProfile,
  buildSupplements,
  type SeedDoctor,
  type SeedIntake,
  type SeedMeasurement,
  type SeedMedication,
  type SeedNote,
  type SeedProfile,
  type SeedSupplement,
} from "./scenario.js";
import { buildTruth, type DayTruth } from "./truth.js";
import { buildWhoop, type WhoopDay } from "./whoop.js";

/** Subir sempre que a saída mudar: faz parte da chave de idempotência do seed_run. */
// Subir esta versão deixa o staging com os dados antigos até se recriar a base: o arranque da api
// avisa (seed ignorado, other_dataset) e continua, em vez de falhar.
export const GENERATOR_VERSION = "1.1.0";

export interface GenerateInput {
  seed: string;
  /** "Hoje", em YYYY-MM-DD. */
  anchorDate: string;
  days?: number;
}

export interface SeedWorkout {
  external_id: string;
  day: string;
  started_at: string;
  ended_at: string;
  sport: string;
  strain: number;
  avg_hr: number;
  max_hr: number;
  kcal: number;
  raw_key: string;
}

export interface GeneratedData {
  generator_version: string;
  seed: string;
  anchor_date: string;
  days: string[];
  truth: DayTruth[];
  whoop: WhoopDay[];
  oura: OuraDay[];
  raw_pages: RawPage[];
  metrics: MetricRow[];
  workouts: SeedWorkout[];
  profile: SeedProfile;
  doctors: SeedDoctor[];
  medication: SeedMedication[];
  supplements: SeedSupplement[];
  intakes: SeedIntake[];
  measurements: SeedMeasurement[];
  notes: (SeedNote & { day: string })[];
  documents: SeedDocument[];
}

export function generate(input: GenerateInput): GeneratedData {
  const { seed, anchorDate } = input;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(anchorDate)) {
    throw new Error("anchorDate tem de ser YYYY-MM-DD.");
  }
  const n = input.days ?? 90;
  const rng = createRng(seed);
  const days = Array.from({ length: n }, (_, k) => addDays(anchorDate, k - (n - 1)));
  const truth = buildTruth(rng, anchorDate, n);
  const whoop = buildWhoop(rng, truth);
  const oura = buildOura(rng, truth);
  const semanaDe = new Map(days.map((d, k) => [d, Math.floor(k / 7)]));
  const supplements = buildSupplements(rng, anchorDate);
  const workouts: SeedWorkout[] = whoop.flatMap((w) =>
    w.workouts.map((x) => ({
      external_id: x.id,
      day: w.day,
      started_at: x.start,
      ended_at: x.end,
      sport: x.sport_name,
      strain: x.score.strain,
      avg_hr: x.score.average_heart_rate,
      max_hr: x.score.max_heart_rate,
      kcal: Math.round(x.score.kilojoule / 4.184),
      raw_key: `whoop:workout:${semanaDe.get(w.day)}`,
    })),
  );
  return {
    generator_version: GENERATOR_VERSION,
    seed,
    anchor_date: anchorDate,
    days,
    truth,
    whoop,
    oura,
    raw_pages: buildRawPages(days, whoop, oura),
    metrics: normalizeMetrics(days, whoop, oura),
    workouts,
    profile: buildProfile(anchorDate),
    doctors: buildDoctors(),
    medication: buildMedication(anchorDate),
    supplements,
    intakes: buildIntakes(rng, supplements, days),
    measurements: buildMeasurements(rng, days),
    notes: buildNotes(anchorDate),
    documents: buildDocuments(rng, anchorDate),
  };
}
