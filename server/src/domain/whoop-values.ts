// Valores diários da Whoop a partir dos registos da API v2 (mapeamento do ADR 0004). Único sítio
// com esta lógica: o normalizador do job de sincronização e o gerador do seed usam-no.

export type MetricValues = Record<string, number | null>;

const r1 = (v: number) => Math.round(v * 10) / 10;
const min = (ms: number) => ms / 60_000;

const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

/** Só os campos lidos; os registos completos (WhoopCycle, etc.) são atribuíveis a isto. */
export interface WhoopDayRecords {
  cycle?: {
    score?: { strain?: number; kilojoule?: number; step_count?: number } | undefined;
  } | null;
  recovery?: {
    score?:
      | {
          recovery_score?: number;
          resting_heart_rate?: number;
          hrv_rmssd_milli?: number;
          spo2_percentage?: number;
          skin_temp_celsius?: number;
        }
      | undefined;
  } | null;
  sleep?: {
    score?:
      | {
          stage_summary?: {
            total_in_bed_time_milli?: number;
            total_light_sleep_time_milli?: number;
            total_slow_wave_sleep_time_milli?: number;
            total_rem_sleep_time_milli?: number;
          };
          respiratory_rate?: number;
          sleep_performance_percentage?: number;
          sleep_efficiency_percentage?: number;
        }
      | undefined;
  } | null;
}

/**
 * Valores da Whoop para um dia. Um registo sem score (PENDING_SCORE, UNSCORABLE) ou um campo em falta
 * dá null: nunca zero. A temperatura como desvio não está aqui (precisa do histórico de 30 dias).
 */
export function whoopDailyValues(d: WhoopDayRecords): MetricValues {
  const rec = d.recovery?.score;
  const sono = d.sleep?.score;
  const fases = sono?.stage_summary;
  const ciclo = d.cycle?.score;
  const leve = num(fases?.total_light_sleep_time_milli);
  const profundo = num(fases?.total_slow_wave_sleep_time_milli);
  const rem = num(fases?.total_rem_sleep_time_milli);
  const cama = num(fases?.total_in_bed_time_milli);
  const kj = num(ciclo?.kilojoule);
  const comMin = (v: number | null): number | null => (v === null ? null : r1(min(v)));
  return {
    hrv: num(rec?.hrv_rmssd_milli),
    fc_repouso: num(rec?.resting_heart_rate),
    sono_duracao:
      leve !== null && profundo !== null && rem !== null ? r1(min(leve + profundo + rem)) : null,
    sono_tempo_na_cama: comMin(cama),
    sono_profundo: comMin(profundo),
    sono_rem: comMin(rem),
    sono_leve: comMin(leve),
    sono_eficiencia: num(sono?.sleep_efficiency_percentage),
    freq_respiratoria: num(sono?.respiratory_rate),
    spo2: num(rec?.spo2_percentage),
    temperatura_pele_whoop: num(rec?.skin_temp_celsius),
    passos: num(ciclo?.step_count),
    energia_total: kj === null ? null : Math.round(kj / 4.184),
    whoop_recovery: num(rec?.recovery_score),
    whoop_strain: num(ciclo?.strain),
    whoop_sleep_performance: num(sono?.sleep_performance_percentage),
  };
}
