// Valores diários da Oura a partir dos registos da API v2 (mapeamento do ADR 0004). Único sítio com
// esta lógica: o normalizador do job de sincronização e o gerador do seed usam-no. A API dá
// durações em segundos; as métricas guardam minutos.

export type MetricValues = Record<string, number | null>;

const r1 = (v: number) => Math.round(v * 10) / 10;
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const minutos = (s: unknown): number | null => {
  const v = num(s);
  return v === null ? null : r1(v / 60);
};

/** Só os campos lidos; os registos completos (OuraSleep, etc.) são atribuíveis a isto. */
export interface OuraDayRecords {
  sleep?: {
    average_hrv?: number | null;
    lowest_heart_rate?: number | null;
    total_sleep_duration?: number | null;
    time_in_bed?: number | null;
    deep_sleep_duration?: number | null;
    rem_sleep_duration?: number | null;
    light_sleep_duration?: number | null;
    efficiency?: number | null;
    average_breath?: number | null;
  } | null;
  daily_sleep?: { score?: number | null } | null;
  daily_readiness?: { score?: number | null; temperature_deviation?: number | null } | null;
  daily_activity?: {
    score?: number | null;
    steps?: number | null;
    total_calories?: number | null;
  } | null;
  daily_spo2?: { spo2_percentage?: { average?: number | null } | null } | null;
}

/** Valores da Oura para um dia. Um campo em falta ou sem score dá null: nunca zero. */
export function ouraDailyValues(d: OuraDayRecords): MetricValues {
  const s = d.sleep;
  return {
    hrv: num(s?.average_hrv),
    fc_repouso: num(s?.lowest_heart_rate),
    sono_duracao: minutos(s?.total_sleep_duration),
    sono_tempo_na_cama: minutos(s?.time_in_bed),
    sono_profundo: minutos(s?.deep_sleep_duration),
    sono_rem: minutos(s?.rem_sleep_duration),
    sono_leve: minutos(s?.light_sleep_duration),
    sono_eficiencia: num(s?.efficiency),
    freq_respiratoria: num(s?.average_breath),
    spo2: num(d.daily_spo2?.spo2_percentage?.average),
    temperatura_desvio: num(d.daily_readiness?.temperature_deviation),
    passos: num(d.daily_activity?.steps),
    energia_total: num(d.daily_activity?.total_calories),
    oura_readiness: num(d.daily_readiness?.score),
    oura_sleep_score: num(d.daily_sleep?.score),
    oura_activity_score: num(d.daily_activity?.score),
  };
}
