// Normalização dos registos da Whoop (API v2) para o "dia" e para treinos. Puro: sem rede nem base
// de dados. O dia é a data local em que ele acordou (ADR 0004): o do fim do sono principal do ciclo,
// calculada com o `timezone_offset` do próprio registo.

import { z } from "zod";
import type { WorkoutInput } from "../domain/ingest-sync.js";
import { lisbonDay } from "../domain/time.js";
import {
  whoopDailyValues,
  type MetricValues,
  type WhoopDayRecords,
} from "../domain/whoop-values.js";

const MS_MIN = 60_000;
const MIN_DIAS_TEMPERATURA = 14;
const JANELA_TEMPERATURA_DIAS = 30;

const num = z.number().finite();
const instante = z.iso.datetime({ offset: true });
const estado = z.string().optional();
// Aceita-se qualquer campo extra; os campos lidos são opcionais e validados ao usar (um score em
// falta dá "sem valor", nunca zero).
const tz = z.string().optional();

const cycleSchema = z.looseObject({
  id: z.union([z.number(), z.string()]).transform(String),
  start: instante,
  end: instante.nullable().optional(),
  timezone_offset: tz,
  score_state: estado,
  score: z.looseObject({}).optional(),
});
const sleepSchema = z.looseObject({
  id: z.union([z.number(), z.string()]).transform(String),
  cycle_id: z.union([z.number(), z.string()]).transform(String).optional(),
  start: instante,
  end: instante,
  timezone_offset: tz,
  nap: z.boolean().optional(),
  score_state: estado,
  score: z.looseObject({}).optional(),
});
const recoverySchema = z.looseObject({
  cycle_id: z.union([z.number(), z.string()]).transform(String),
  sleep_id: z.union([z.number(), z.string()]).transform(String).optional(),
  score_state: estado,
  score: z.looseObject({}).optional(),
});
const workoutSchema = z.looseObject({
  id: z.union([z.number(), z.string()]).transform(String),
  start: instante,
  end: instante,
  sport_name: z.string().nullable().optional(),
  score_state: estado,
  score: z
    .looseObject({
      strain: num.optional(),
      average_heart_rate: num.optional(),
      max_heart_rate: num.optional(),
      kilojoule: num.optional(),
    })
    .optional(),
});

export interface RawRecord {
  /** Id de `arquivo.raw_sync` da página de onde o registo veio. */
  rawId: number;
  record: unknown;
}

export interface WhoopRecords {
  cycles: RawRecord[];
  recoveries: RawRecord[];
  sleeps: RawRecord[];
  workouts: RawRecord[];
}

export interface DayValues {
  day: string;
  /** Só métricas com valor da Whoop (null nunca entra). */
  values: Record<string, number>;
  /** Páginas de arquivo de onde vem cada métrica. */
  rawIds: Record<string, number[]>;
}

export interface NormalizedWhoop {
  days: DayValues[];
  workouts: WorkoutInput[];
  /** Registos ignorados por não terem o formato esperado ou por não se saber a que dia pertencem. */
  skipped: number;
}

/** Desvio de "+01:00" / "-05:30" / "Z" em minutos; null se inválido. */
function offsetMinutes(texto: string | undefined): number | null {
  if (texto === undefined) return null;
  if (texto === "Z") return 0;
  const m = /^([+-])(\d{2}):?(\d{2})$/.exec(texto);
  if (!m) return null;
  const min = Number(m[2]) * 60 + Number(m[3]);
  return m[1] === "-" ? -min : min;
}

/** Data local (YYYY-MM-DD) de um instante, com o `timezone_offset` do registo (Lisboa se faltar). */
export function localDay(instanteIso: string, offset: string | undefined): string {
  const ms = Date.parse(instanteIso);
  const o = offsetMinutes(offset);
  return o === null
    ? lisbonDay(new Date(ms))
    : new Date(ms + o * MS_MIN).toISOString().slice(0, 10);
}

function scored<T extends { score_state?: string | undefined; score?: object | undefined }>(
  r: T,
): object | undefined {
  return r.score_state === "SCORED" ? r.score : undefined;
}

type MetricRecord = "recovery" | "sleep" | "cycle";
const REGISTO_DA_METRICA: Record<string, MetricRecord> = {
  hrv: "recovery",
  fc_repouso: "recovery",
  spo2: "recovery",
  temperatura_pele_whoop: "recovery",
  temperatura_desvio: "recovery",
  whoop_recovery: "recovery",
  sono_duracao: "sleep",
  sono_tempo_na_cama: "sleep",
  sono_profundo: "sleep",
  sono_rem: "sleep",
  sono_leve: "sleep",
  sono_eficiencia: "sleep",
  freq_respiratoria: "sleep",
  whoop_sleep_performance: "sleep",
  passos: "cycle",
  energia_total: "cycle",
  whoop_strain: "cycle",
};

function mediana(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? (s[m] as number) : ((s[m - 1] as number) + (s[m] as number)) / 2;
}

interface Dia {
  sleep?: { data: z.output<typeof sleepSchema>; rawId: number };
  cycle?: { data: z.output<typeof cycleSchema>; rawId: number };
  recovery?: { data: z.output<typeof recoverySchema>; rawId: number };
}

/**
 * @param temperaturasAnteriores temperatura absoluta da pele (Whoop) por dia, já gravada: serve para
 *   o desvio de um dia no início da janela. Os valores desta execução substituem-nos.
 */
export function normalizeWhoop(
  records: WhoopRecords,
  temperaturasAnteriores: ReadonlyMap<string, number> = new Map(),
): NormalizedWhoop {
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
  const sleeps = parse(sleepSchema, records.sleeps).filter((s) => s.data.nap !== true);
  const cycles = parse(cycleSchema, records.cycles);
  const recoveries = parse(recoverySchema, records.recoveries);

  const dias = new Map<string, Dia>();
  const cicloPorId = new Map(cycles.map((c) => [c.data.id, c]));
  const cicloComSono = new Set<string>();
  // Sono principal por dia: o mais longo (uma sesta mal marcada não o substitui).
  for (const s of sleeps) {
    const dia = localDay(s.data.end, s.data.timezone_offset);
    const atual = dias.get(dia)?.sleep;
    const dur = (x: { data: { start: string; end: string } }) =>
      Date.parse(x.data.end) - Date.parse(x.data.start);
    if (!atual || dur(s) > dur(atual)) dias.set(dia, { ...dias.get(dia), sleep: s });
  }
  for (const [, d] of dias) {
    const s = d.sleep as NonNullable<Dia["sleep"]>;
    if (s.data.cycle_id !== undefined) {
      cicloComSono.add(s.data.cycle_id);
      const c = cicloPorId.get(s.data.cycle_id);
      if (c) d.cycle = c;
    }
    d.recovery = recoveries.find(
      (r) => r.data.sleep_id === s.data.id || r.data.cycle_id === s.data.cycle_id,
    );
  }
  // Ciclo fechado sem sono nesta execução: fica no dia local do seu ponto médio (se esse dia estiver livre).
  // Um ciclo em curso (sem `end`) sem sono nunca entra: o dia dele ainda não acabou.
  for (const c of cycles) {
    if (cicloComSono.has(c.data.id) || !c.data.end) continue;
    const meio = (Date.parse(c.data.start) + Date.parse(c.data.end)) / 2;
    const dia = localDay(new Date(meio).toISOString(), c.data.timezone_offset);
    const d = dias.get(dia) ?? {};
    if (!d.cycle) dias.set(dia, { ...d, cycle: c });
  }
  const totalCiclos = cycles.length;
  const usados = new Set([...dias.values()].map((d) => d.cycle?.data.id).filter(Boolean));
  skipped += totalCiclos - usados.size;
  skipped += recoveries.filter((r) => ![...dias.values()].some((d) => d.recovery === r)).length;

  const ordenados = [...dias.keys()].sort();
  const temperaturas = new Map(temperaturasAnteriores);
  const out: DayValues[] = [];
  for (const dia of ordenados) {
    const d = dias.get(dia) as Dia;
    const registo = <K extends keyof WhoopDayRecords>(
      x: { data: { score_state?: string | undefined; score?: object | undefined } } | undefined,
    ): WhoopDayRecords[K] => (x ? ({ score: scored(x.data) } as WhoopDayRecords[K]) : null);
    const valores: MetricValues = whoopDailyValues({
      cycle: registo<"cycle">(d.cycle),
      recovery: registo<"recovery">(d.recovery),
      sleep: registo<"sleep">(d.sleep),
    });
    const abs = valores["temperatura_pele_whoop"] ?? null;
    if (abs !== null) {
      // Desvio face à mediana dos 30 dias anteriores; só depois de 14 dias de dados.
      const anteriores = [...temperaturas]
        .filter(([x]) => x < dia && x >= isoMenosDias(dia, JANELA_TEMPERATURA_DIAS))
        .map(([, t]) => t);
      valores["temperatura_desvio"] =
        anteriores.length >= MIN_DIAS_TEMPERATURA
          ? Math.round((abs - mediana(anteriores)) * 100) / 100
          : null;
      temperaturas.set(dia, abs);
    }
    const values: Record<string, number> = {};
    const rawIds: Record<string, number[]> = {};
    for (const [metrica, v] of Object.entries(valores)) {
      if (v === null) continue;
      const fonte = d[REGISTO_DA_METRICA[metrica] as MetricRecord];
      values[metrica] = v;
      rawIds[metrica] = fonte ? [fonte.rawId] : [];
    }
    if (Object.keys(values).length > 0) out.push({ day: dia, values, rawIds });
  }

  const workouts: WorkoutInput[] = [];
  for (const w of parse(workoutSchema, records.workouts)) {
    const sc = w.data.score_state === "SCORED" ? w.data.score : undefined;
    const kj = sc?.kilojoule;
    workouts.push({
      external_id: w.data.id,
      started_at: w.data.start,
      ended_at: w.data.end,
      sport: w.data.sport_name ?? null,
      strain: sc?.strain ?? null,
      avg_hr: sc?.average_heart_rate === undefined ? null : Math.round(sc.average_heart_rate),
      max_hr: sc?.max_heart_rate === undefined ? null : Math.round(sc.max_heart_rate),
      kcal: kj === undefined ? null : Math.round(kj / 4.184),
      raw_sync_id: w.rawId,
    });
  }
  return { days: out, workouts, skipped };
}

function isoMenosDias(dia: string, n: number): string {
  return new Date(Date.parse(`${dia}T00:00:00Z`) - n * 86_400_000).toISOString().slice(0, 10);
}
