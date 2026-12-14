// Métricas diárias normalizadas a partir dos payloads de cada marca (mapeamento do ADR 0004)
// e do valor final por applySourceRule. Não é o normalizador de produção (issue D1): serve
// o gerador, e lê os mesmos campos que o ADR cita.

import { METRICS_CATALOG } from "../domain/metrics-catalog.js";
import { applySourceRule } from "../domain/source-rule.js";
import type { OuraDay } from "./oura.js";
import type { WhoopDay } from "./whoop.js";

export interface MetricRow {
  day: string;
  metric: string;
  value: number;
  unit: string;
  source_used: "whoop" | "oura" | "average";
  source_values: { whoop: number | null; oura: number | null };
  divergent: boolean;
  /** Páginas de arquivo de onde vem (`marca:endpoint:semana`), resolvidas no carregamento. */
  raw_keys: string[];
}

type Valores = Record<string, number | null>;

/** metric -> [endpoint Whoop, endpoint Oura] */
const ENDPOINTS: Record<string, [string | null, string | null]> = {
  hrv: ["recovery", "sleep"],
  fc_repouso: ["recovery", "sleep"],
  sono_duracao: ["sleep", "sleep"],
  sono_tempo_na_cama: ["sleep", "sleep"],
  sono_profundo: ["sleep", "sleep"],
  sono_rem: ["sleep", "sleep"],
  sono_leve: ["sleep", "sleep"],
  sono_eficiencia: ["sleep", "sleep"],
  freq_respiratoria: ["sleep", "sleep"],
  spo2: ["recovery", "daily_spo2"],
  temperatura_desvio: ["recovery", "daily_readiness"],
  temperatura_pele_whoop: ["recovery", null],
  passos: ["cycle", "daily_activity"],
  energia_total: ["cycle", "daily_activity"],
  whoop_recovery: ["recovery", null],
  whoop_strain: ["cycle", null],
  whoop_sleep_performance: ["sleep", null],
  oura_readiness: [null, "daily_readiness"],
  oura_sleep_score: [null, "daily_sleep"],
  oura_activity_score: [null, "daily_activity"],
};

const r1 = (v: number) => Math.round(v * 10) / 10;
const min = (ms: number) => ms / 60_000;

function valoresWhoop(d: WhoopDay): Valores {
  const s = d.sleep.score.stage_summary;
  const rec = d.recovery.score;
  return {
    hrv: rec.hrv_rmssd_milli,
    fc_repouso: rec.resting_heart_rate,
    sono_duracao: r1(
      min(
        s.total_light_sleep_time_milli +
          s.total_slow_wave_sleep_time_milli +
          s.total_rem_sleep_time_milli,
      ),
    ),
    sono_tempo_na_cama: r1(min(s.total_in_bed_time_milli)),
    sono_profundo: r1(min(s.total_slow_wave_sleep_time_milli)),
    sono_rem: r1(min(s.total_rem_sleep_time_milli)),
    sono_leve: r1(min(s.total_light_sleep_time_milli)),
    sono_eficiencia: d.sleep.score.sleep_efficiency_percentage,
    freq_respiratoria: d.sleep.score.respiratory_rate,
    spo2: rec.spo2_percentage,
    temperatura_pele_whoop: rec.skin_temp_celsius,
    passos: d.cycle.score.step_count,
    energia_total: Math.round(d.cycle.score.kilojoule / 4.184),
    whoop_recovery: rec.recovery_score,
    whoop_strain: d.cycle.score.strain,
    whoop_sleep_performance: d.sleep.score.sleep_performance_percentage,
  };
}

function valoresOura(d: OuraDay): Valores {
  const s = d.sleep;
  return {
    hrv: s.average_hrv,
    fc_repouso: s.lowest_heart_rate,
    sono_duracao: r1(s.total_sleep_duration / 60),
    sono_tempo_na_cama: r1(s.time_in_bed / 60),
    sono_profundo: r1(s.deep_sleep_duration / 60),
    sono_rem: r1(s.rem_sleep_duration / 60),
    sono_leve: r1(s.light_sleep_duration / 60),
    sono_eficiencia: s.efficiency,
    freq_respiratoria: s.average_breath,
    spo2: d.daily_spo2.spo2_percentage.average,
    temperatura_desvio: d.daily_readiness.temperature_deviation,
    passos: d.daily_activity.steps,
    energia_total: d.daily_activity.total_calories,
    oura_readiness: d.daily_readiness.score,
    oura_sleep_score: d.daily_sleep.score,
    oura_activity_score: d.daily_activity.score,
  };
}

function mediana(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? (s[m] as number) : ((s[m - 1] as number) + (s[m] as number)) / 2;
}

const MIN_DIAS_WHOOP_TEMP = 14;

export function normalizeMetrics(days: string[], whoop: WhoopDay[], oura: OuraDay[]): MetricRow[] {
  const w = new Map(whoop.map((d) => [d.day, d]));
  const o = new Map(oura.map((d) => [d.day, d]));
  const tempsWhoop: { day: number; temp: number }[] = [];
  const rows: MetricRow[] = [];

  days.forEach((day, k) => {
    const wd = w.get(day);
    const od = o.get(day);
    const wv = wd ? valoresWhoop(wd) : {};
    const ov = od ? valoresOura(od) : {};

    // Temperatura da Whoop: desvio face à mediana dos 30 dias anteriores; só depois de 14 dias de dados.
    const abs = wv["temperatura_pele_whoop"];
    if (typeof abs === "number") {
      const anteriores = tempsWhoop.filter((x) => x.day >= k - 30).map((x) => x.temp);
      wv["temperatura_desvio"] =
        anteriores.length >= MIN_DIAS_WHOOP_TEMP
          ? Math.round((abs - mediana(anteriores)) * 100) / 100
          : null;
      tempsWhoop.push({ day: k, temp: abs });
    }

    for (const def of METRICS_CATALOG) {
      const vw = wv[def.key] ?? null;
      const vo = ov[def.key] ?? null;
      const res = applySourceRule(def.key, { whoop: vw, oura: vo });
      if (res.value === null || res.source_used === null) continue;
      const [ew, eo] = ENDPOINTS[def.key] as [string | null, string | null];
      const semana = Math.floor(k / 7);
      const raw_keys = [
        ...(vw !== null && ew ? [`whoop:${ew}:${semana}`] : []),
        ...(vo !== null && eo ? [`oura:${eo}:${semana}`] : []),
      ];
      rows.push({
        day,
        metric: def.key,
        value: res.value,
        unit: def.unit,
        source_used: res.source_used,
        source_values: { whoop: vw, oura: vo },
        divergent: res.divergent,
        raw_keys,
      });
    }
  });
  return rows;
}
