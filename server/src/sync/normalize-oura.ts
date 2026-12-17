// Normalização dos registos da Oura (API v2) para o "dia" e para treinos. Puro: sem rede nem base de
// dados. O dia é o campo `day` que a Oura atribui (a data local em que ele acordou). O mapeamento dos
// valores é o de `domain/oura-values.ts`, o mesmo do gerador. O Readiness, a pontuação do sono e a de
// atividade são scores da Oura: ficam em `oura_*`, nunca se misturam com os da Whoop.

import { z } from "zod";
import type { WorkoutInput } from "../domain/ingest-sync.js";
import { ouraDailyValues, type MetricValues } from "../domain/oura-values.js";
import type { DayValues, RawRecord } from "./normalize-whoop.js";

const dia = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const instante = z.iso.datetime({ offset: true });
const id = z.union([z.number(), z.string()]).transform(String);

// Aceita-se qualquer campo extra. Cada campo lido é opcional e tolerante: um valor com tipo inesperado
// vale "sem valor" (null), nunca zero, e não deita fora o resto do registo.
const n = z.number().finite().nullable().optional().catch(undefined);
const diarioSchema = z.looseObject({ id: id.optional(), day: dia });
const sonoSchema = diarioSchema.extend({
  type: z.string().nullable().optional().catch(undefined),
  total_sleep_duration: n,
  time_in_bed: n,
  deep_sleep_duration: n,
  rem_sleep_duration: n,
  light_sleep_duration: n,
  efficiency: n,
  average_hrv: n,
  lowest_heart_rate: n,
  average_breath: n,
});
const scoreSchema = diarioSchema.extend({ score: n });
const prontidaoSchema = scoreSchema.extend({ temperature_deviation: n });
const atividadeSchema = scoreSchema.extend({ steps: n, total_calories: n });
const spo2Schema = diarioSchema.extend({
  spo2_percentage: z.looseObject({ average: n }).nullable().optional().catch(undefined),
});
const treinoSchema = z.looseObject({
  id,
  start_datetime: instante,
  end_datetime: instante,
  activity: z.string().nullable().optional(),
  label: z.string().nullable().optional(),
  calories: z.number().nullable().optional(),
});

export interface OuraRecords {
  sleeps: RawRecord[];
  dailySleep: RawRecord[];
  dailyReadiness: RawRecord[];
  dailySpo2: RawRecord[];
  dailyActivity: RawRecord[];
  workouts: RawRecord[];
}

export interface NormalizedOura {
  days: DayValues[];
  workouts: WorkoutInput[];
  /** Registos ignorados por não terem o formato esperado, serem sestas ou sono apagado. */
  skipped: number;
}

type Fonte = "sleep" | "daily_sleep" | "daily_readiness" | "daily_spo2" | "daily_activity";
const FONTE_DA_METRICA: Record<string, Fonte> = {
  hrv: "sleep",
  fc_repouso: "sleep",
  sono_duracao: "sleep",
  sono_tempo_na_cama: "sleep",
  sono_profundo: "sleep",
  sono_rem: "sleep",
  sono_leve: "sleep",
  sono_eficiencia: "sleep",
  freq_respiratoria: "sleep",
  spo2: "daily_spo2",
  temperatura_desvio: "daily_readiness",
  passos: "daily_activity",
  energia_total: "daily_activity",
  oura_readiness: "daily_readiness",
  oura_sleep_score: "daily_sleep",
  oura_activity_score: "daily_activity",
};

interface Com<S extends z.ZodType> {
  data: z.output<S>;
  rawId: number;
}
interface Dia {
  sleep?: Com<typeof sonoSchema>;
  daily_sleep?: Com<typeof scoreSchema>;
  daily_readiness?: Com<typeof prontidaoSchema>;
  daily_spo2?: Com<typeof spo2Schema>;
  daily_activity?: Com<typeof atividadeSchema>;
}

export function normalizeOura(records: OuraRecords): NormalizedOura {
  let skipped = 0;
  const parse = <S extends z.ZodType>(schema: S, rs: RawRecord[]) =>
    rs.flatMap((r) => {
      const p = schema.safeParse(r.record);
      if (!p.success) {
        skipped++;
        return [];
      }
      return [{ data: p.data as z.output<S>, rawId: r.rawId }];
    });
  const dias = new Map<string, Dia>();
  const diaDe = (d: string): Dia => {
    let x = dias.get(d);
    if (!x) dias.set(d, (x = {}));
    return x;
  };

  // Sono principal por dia: só `long_sleep` (sestas, descanso e sono apagado ficam de fora), o mais longo.
  for (const s of parse(sonoSchema, records.sleeps)) {
    if (s.data.type !== undefined && s.data.type !== null && s.data.type !== "long_sleep") {
      skipped++;
      continue;
    }
    const d = diaDe(s.data.day);
    const duracao = (x: { data: { total_sleep_duration?: number | null | undefined } }) =>
      x.data.total_sleep_duration ?? 0;
    if (!d.sleep || duracao(s) > duracao(d.sleep)) {
      if (d.sleep) skipped++;
      d.sleep = s;
    } else skipped++;
  }
  for (const r of parse(scoreSchema, records.dailySleep)) diaDe(r.data.day).daily_sleep = r;
  for (const r of parse(prontidaoSchema, records.dailyReadiness))
    diaDe(r.data.day).daily_readiness = r;
  for (const r of parse(spo2Schema, records.dailySpo2)) diaDe(r.data.day).daily_spo2 = r;
  for (const r of parse(atividadeSchema, records.dailyActivity))
    diaDe(r.data.day).daily_activity = r;

  const out: DayValues[] = [];
  for (const dia of [...dias.keys()].sort()) {
    const d = dias.get(dia) as Dia;
    const valores: MetricValues = ouraDailyValues({
      sleep: d.sleep?.data,
      daily_sleep: d.daily_sleep?.data,
      daily_readiness: d.daily_readiness?.data,
      daily_spo2: d.daily_spo2?.data,
      daily_activity: d.daily_activity?.data,
    });
    const values: Record<string, number> = {};
    const rawIds: Record<string, number[]> = {};
    for (const [metrica, v] of Object.entries(valores)) {
      if (v === null) continue;
      const fonte = d[FONTE_DA_METRICA[metrica] as Fonte];
      values[metrica] = v;
      rawIds[metrica] = fonte ? [fonte.rawId] : [];
    }
    if (Object.keys(values).length > 0) out.push({ day: dia, values, rawIds });
  }

  const workouts: WorkoutInput[] = [];
  for (const w of parse(treinoSchema, records.workouts)) {
    const kcal = w.data.calories;
    workouts.push({
      // O prefixo evita colisões com os identificadores da Whoop (`external_id` é único).
      external_id: `oura:${w.data.id}`,
      started_at: w.data.start_datetime,
      ended_at: w.data.end_datetime,
      sport: w.data.label ?? w.data.activity ?? null,
      strain: null,
      avg_hr: null,
      max_hr: null,
      kcal: kcal === null || kcal === undefined ? null : Math.round(kcal),
      raw_sync_id: w.rawId,
    });
  }
  return { days: out, workouts, skipped };
}
