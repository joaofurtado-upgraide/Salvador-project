// Leitura: perfil, medicação e médicos.
import { z } from "zod";
import type { Queryable } from "../db/db.js";
import { lisbonDay } from "./time.js";

export const getProfileInput = z.strictObject({
  include_stopped: z
    .boolean()
    .default(false)
    .describe("Incluir também a medicação parada. Omissão: false."),
});

export interface MedicationItem {
  id: string;
  name: string;
  dose: string | null;
  schedule: string | null;
  started_on: string | null;
  stopped_on: string | null;
}

export interface ProfileResult {
  profile: {
    age: number | null;
    sex: string | null;
    height_cm: number | null;
    weight_kg: number | null;
    history: string | null;
    goals: string | null;
    updated_at: string;
  } | null;
  medication: MedicationItem[];
  stopped?: MedicationItem[];
  doctors: Array<{
    id: string;
    name: string;
    specialty: string | null;
    language: string | null;
    email: string | null;
    clinic: string | null;
  }>;
}

export async function getProfile(
  db: Queryable,
  input: z.output<typeof getProfileInput>,
  now: Date,
): Promise<ProfileResult> {
  const hoje = lisbonDay(now);
  const [p, med, docs] = await Promise.all([
    db.query<Omit<NonNullable<ProfileResult["profile"]>, "updated_at"> & { updated_at: Date }>(
      `select case when birth_date is null then null
                   else date_part('year', age($1::date, birth_date))::int end as age,
              sex, height_cm, weight_kg, history, goals, updated_at
         from factos.profile where id = 1`,
      [hoje],
    ),
    db.query<MedicationItem>(
      `select id, name, dose, schedule, started_on::text as started_on,
              stopped_on::text as stopped_on
         from factos.medication order by started_on nulls last, name`,
    ),
    db.query<ProfileResult["doctors"][number]>(
      "select id, name, specialty, language, email, clinic from factos.doctor order by name, id",
    ),
  ]);
  const linha = p.rows[0];
  const parada = (m: MedicationItem) => m.stopped_on !== null && m.stopped_on <= hoje;
  const out: ProfileResult = {
    profile: linha ? { ...linha, updated_at: linha.updated_at.toISOString() } : null,
    medication: med.rows.filter((m) => !parada(m)),
    doctors: docs.rows,
  };
  if (input.include_stopped) out.stopped = med.rows.filter(parada);
  return out;
}
