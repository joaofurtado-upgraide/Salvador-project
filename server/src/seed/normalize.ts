// Métricas diárias normalizadas a partir dos payloads de cada marca (mapeamento do ADR 0004)
// e do valor final por applySourceRule. Não é o normalizador de produção (issue D1): serve
// o gerador, e lê os mesmos campos que o ADR cita.

import { METRICS_CATALOG } from "../domain/metrics-catalog.js";
import { applySourceRule } from "../domain/source-rule.js";
import { ouraDailyValues } from "../domain/oura-values.js";
import { whoopDailyValues } from "../domain/whoop-values.js";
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

const valoresWhoop = (d: WhoopDay): Valores => whoopDailyValues(d);

const valoresOura = (d: OuraDay): Valores => ouraDailyValues(d);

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
