// Leitura: séries de métricas diárias, agregadas no Postgres (QR5: números vêm de SQL).
import { z } from "zod";
import type { Queryable } from "../db/db.js";
import { METRICS_CATALOG, getMetric, type MetricDef } from "./metrics-catalog.js";
import { summarizeSupplementChange, type SupplementChangeRow } from "./supplement-summary.js";
import { addDays, daysBetween, lisbonDay } from "./time.js";

// A spec diz 1 000, mas 1 000 pontos com 3 valores e fonte ultrapassam os 100 000 caracteres (QR7).
export const MAX_POINTS = 800;
const MAX_DAYS = 1096; // 3 anos
const MAX_METRICS = 6;
const CHAVES = METRICS_CATALOG.map((m) => m.key) as [string, ...string[]];

export const getMetricsInput = z
  .strictObject({
    metrics: z
      .array(z.enum(CHAVES))
      .min(1)
      .max(MAX_METRICS)
      .describe("De 1 a 6 chaves de métricas (ver list_metrics)."),
    from: z.iso.date().describe("Primeiro dia, YYYY-MM-DD."),
    to: z.iso.date().describe("Último dia, YYYY-MM-DD (máximo 3 anos depois de from)."),
    granularity: z
      .enum(["day", "week", "month", "auto"])
      .default("auto")
      .describe(
        "day, week, month ou auto (até 62 dias: dia; até 366: semana; acima: mês). Omissão: auto.",
      ),
  })
  .refine((v) => v.from <= v.to, {
    message: "from tem de ser anterior ou igual a to",
    path: ["to"],
  })
  .refine((v) => daysBetween(v.from, v.to) <= MAX_DAYS, {
    message: "o intervalo máximo é de 3 anos",
    path: ["to"],
  });

export type Granularity = "day" | "week" | "month";
export type SourceUsedAgg = "whoop" | "oura" | "average" | "mixed";

export interface SeriesPoint {
  period_start: string;
  value: number | null;
  whoop: number | null;
  oura: number | null;
  source_used: SourceUsedAgg;
  days_with_data: number;
}

export interface MetricSeries {
  key: string;
  name: string;
  unit: string;
  kind: MetricDef["kind"];
  granularity: Granularity;
  series: SeriesPoint[];
  period_avg: number | null;
  prev_30d_avg: number | null;
  missing_days: number;
  divergent_days: number | null;
}

export interface SupplementEvent {
  effective_date: string;
  supplement: string;
  change_type: SupplementChangeRow["change_type"];
  summary_pt: string;
}

export interface MetricsResult {
  from: string;
  to: string;
  metrics: MetricSeries[];
  events: SupplementEvent[];
  truncated: boolean;
}

export function resolveGranularity(g: Granularity | "auto", from: string, to: string): Granularity {
  if (g !== "auto") return g;
  const dias = daysBetween(from, to);
  return dias <= 62 ? "day" : dias <= 366 ? "week" : "month";
}

/**
 * Fonte de um período: a mais frequente entre os dias; `mixed` se nenhuma tiver mais de 50%
 * dos dias com dados.
 */
export function aggregateSource(contagens: Record<string, number>, total: number): SourceUsedAgg {
  let melhor: SourceUsedAgg = "mixed";
  let n = 0;
  for (const k of ["whoop", "oura", "average"] as const) {
    if ((contagens[k] ?? 0) > n) {
      n = contagens[k] ?? 0;
      melhor = k;
    }
  }
  return n * 2 > total ? melhor : "mixed";
}

interface LinhaSerie {
  period_start: string;
  value: number | null;
  whoop: number | null;
  oura: number | null;
  n_whoop: number;
  n_oura: number;
  n_average: number;
  days_with_data: number;
}

/** Temperaturas (°C) pedem 2 casas decimais; o resto, 1. */
const casas = (m: MetricDef): 1 | 2 => (m.unit.includes("°C") ? 2 : 1);

async function serie(
  db: Queryable,
  m: MetricDef,
  from: string,
  to: string,
  g: Granularity,
): Promise<SeriesPoint[]> {
  const r = await db.query<LinhaSerie>(
    `select (date_trunc($4, day::timestamp))::date::text as period_start,
            round(avg(value), ${casas(m)}) as value,
            round(avg((source_values->>'whoop')::numeric), ${casas(m)}) as whoop,
            round(avg((source_values->>'oura')::numeric), ${casas(m)}) as oura,
            (count(*) filter (where source_used = 'whoop'))::int as n_whoop,
            (count(*) filter (where source_used = 'oura'))::int as n_oura,
            (count(*) filter (where source_used = 'average'))::int as n_average,
            count(*)::int as days_with_data
       from factos.daily_metric
      where metric = $1 and day between $2 and $3 and value is not null
      group by 1 order by 1`,
    [m.key, from, to, g],
  );
  return r.rows.map((l) => ({
    period_start: l.period_start,
    value: l.value,
    // Scores de marca: só a marca dona; nunca se mistura com a outra.
    whoop: m.kind === "brand_score" && !m.sources.includes("whoop") ? null : l.whoop,
    oura: m.kind === "brand_score" && !m.sources.includes("oura") ? null : l.oura,
    source_used: aggregateSource(
      { whoop: l.n_whoop, oura: l.n_oura, average: l.n_average },
      l.days_with_data,
    ),
    days_with_data: l.days_with_data,
  }));
}

async function estatisticas(
  db: Queryable,
  m: MetricDef,
  from: string,
  to: string,
  hoje: string,
): Promise<Pick<MetricSeries, "period_avg" | "prev_30d_avg" | "missing_days" | "divergent_days">> {
  const prevDe = addDays(from, -30);
  const prevAte = addDays(from, -1);
  const r = await db.query<{
    period_avg: number | null;
    prev: number | null;
    com_dados: number;
    divergentes: number;
  }>(
    `select round(avg(value) filter (where day between $2 and $3), ${casas(m)}) as period_avg,
            round(avg(value) filter (where day between $4 and $5), ${casas(m)}) as prev,
            (count(*) filter (where day between $2 and $3 and value is not null))::int as com_dados,
            (count(*) filter (where day between $2 and $3 and divergent))::int as divergentes
       from factos.daily_metric
      where metric = $1 and day between $4 and $3`,
    [m.key, from, to, prevDe, prevAte],
  );
  const l = r.rows[0];
  // Dias futuros não são "em falta".
  const fim = to < hoje ? to : hoje;
  const esperados = daysBetween(from, fim);
  return {
    period_avg: l?.period_avg ?? null,
    prev_30d_avg: l?.prev ?? null,
    missing_days: Math.max(0, esperados - (l?.com_dados ?? 0)),
    divergent_days: m.kind === "physical" ? (l?.divergentes ?? 0) : null,
  };
}

interface LinhaEvento {
  effective_date: string;
  name: string;
  change_type: SupplementEvent["change_type"];
  field: string | null;
  before: Record<string, unknown> | null;
  after: Record<string, unknown> | null;
}

/** Mudanças de suplementos com data efetiva no intervalo (marcadores dos gráficos). */
export async function listSupplementEvents(
  db: Queryable,
  from: string,
  to: string,
): Promise<SupplementEvent[]> {
  const [mudancas, blocos] = await Promise.all([
    db.query<LinhaEvento>(
      `select c.effective_date::text, s.name, c.change_type, c.field, c.before, c.after
         from factos.supplement_change c join factos.supplement s on s.id = c.supplement_id
        where c.effective_date between $1 and $2
        order by c.effective_date, s.name, c.recorded_at`,
      [from, to],
    ),
    db.query<{ key: string; label_pt: string }>(
      "select key, label_pt from factos.supplement_block",
    ),
  ]);
  const etiquetas = new Map(blocos.rows.map((b) => [b.key, b.label_pt]));
  return mudancas.rows.map((c) => ({
    effective_date: c.effective_date,
    supplement: c.name,
    change_type: c.change_type,
    summary_pt: summarizeSupplementChange(
      {
        supplement: c.name,
        change_type: c.change_type,
        field: c.field,
        before: c.before,
        after: c.after,
      },
      etiquetas,
    ),
  }));
}

/** `input` já validado por `getMetricsInput`. `now` define "hoje" (Europe/Lisbon). */
export async function getMetrics(
  db: Queryable,
  input: z.output<typeof getMetricsInput>,
  now: Date,
): Promise<MetricsResult> {
  const { from, to } = input;
  const g = resolveGranularity(input.granularity, from, to);
  const hoje = lisbonDay(now);
  const chaves = [...new Set(input.metrics)];
  const metrics: MetricSeries[] = [];
  for (const chave of chaves) {
    const m = getMetric(chave) as MetricDef;
    const [pontos, est] = await Promise.all([
      serie(db, m, from, to, g),
      estatisticas(db, m, from, to, hoje),
    ]);
    metrics.push({
      key: m.key,
      name: m.name_pt,
      unit: m.unit,
      kind: m.kind,
      granularity: g,
      series: pontos,
      ...est,
    });
  }
  // Limite global: acima de MAX_POINTS pontos reparte-se por igual e ficam os mais recentes.
  const total = metrics.reduce((a, m) => a + m.series.length, 0);
  const truncated = total > MAX_POINTS;
  if (truncated) {
    const por = Math.floor(MAX_POINTS / metrics.length);
    for (const m of metrics) m.series = m.series.slice(-por);
  }
  return { from, to, metrics, events: await listSupplementEvents(db, from, to), truncated };
}
