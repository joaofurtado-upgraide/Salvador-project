// Entrada da frase do dia: agregação dos últimos 30 dias, toda em SQL (valores nunca calculados
// pelo LLM). A regra de fonte já foi aplicada no ingest (factos.daily_metric.value); os scores de
// marca são métricas próprias e nunca se misturam com as físicas.
import type { Queryable } from "../../db/db.js";
import { getIntakes } from "../intakes-read.js";
import { METRICS_CATALOG, getMetric, type MetricDef } from "../metrics-catalog.js";
import { getSupplementChanges } from "../supplements-read.js";
import { addDays } from "../time.js";
import { readTodayMetrics } from "../today.js";

export const INSIGHT_WINDOW_DAYS = 30;

export interface InsightMetric {
  key: string;
  name: string;
  unit: string;
  kind: MetricDef["kind"];
  /** Dias com valor na janela. */
  days_with_data: number;
  avg_30d: number;
  min_30d: number;
  max_30d: number;
  /** Média dos últimos 7 dias da janela (nulo sem valores). */
  avg_7d: number | null;
  /** Valor do dia da frase (nulo se a noite ainda não chegou). */
  today: number | null;
  sources: Record<string, number>;
}

export interface InsightInputs {
  day: string;
  window: { from: string; to: string };
  /** Métricas do ecrã Hoje sem valor para hoje (a noite não está completa se houver alguma). */
  missing: string[];
  complete: boolean;
  metrics: InsightMetric[];
  supplements: {
    adherence_total_pct: number | null;
    by_supplement: Array<{ name: string; pct: number | null; expected: number; taken: number }>;
  };
  supplement_changes: Array<{
    supplement: string;
    change_type: string;
    field: string | null;
    effective_date: string;
    summary_pt: string;
  }>;
}

/** Métricas do ecrã Hoje que ainda não têm valor para o dia (dados da noite por chegar). */
export async function missingTodayMetrics(db: Queryable, day: string): Promise<string[]> {
  const { metrics } = await readTodayMetrics(db);
  const r = await db.query<{ metric: string }>(
    `select metric from factos.daily_metric where day = $1 and metric = any($2::text[]) and value is not null`,
    [day, metrics],
  );
  const tem = new Set(r.rows.map((x) => x.metric));
  return metrics.filter((k) => !tem.has(k));
}

interface LinhaMetrica {
  metric: string;
  n: number;
  avg: number;
  min: number;
  max: number;
  avg7: number | null;
  today: number | null;
  sources: Record<string, number>;
}

const casas = (m: MetricDef): number => (m.unit.includes("°C") ? 2 : 1);

export async function collectInsightInputs(
  db: Queryable,
  day: string,
  now: Date,
): Promise<InsightInputs> {
  const from = addDays(day, -(INSIGHT_WINDOW_DAYS - 1));
  const chaves = METRICS_CATALOG.map((m) => m.key);
  const [missing, linhas, intakes, changes] = await Promise.all([
    missingTodayMetrics(db, day),
    db.query<LinhaMetrica>(
      `select metric, count(*)::int as n, avg(value)::float8 as avg, min(value)::float8 as min,
              max(value)::float8 as max,
              (avg(value) filter (where day > $2::date - 7))::float8 as avg7,
              (max(value) filter (where day = $2::date))::float8 as today,
              jsonb_object_agg(src, c) as sources
         from (
           select metric, value, day, coalesce(source_used, 'none') as src,
                  count(*) over (partition by metric, coalesce(source_used, 'none')) as c
             from factos.daily_metric
            where value is not null and day between $1::date and $2::date and metric = any($3::text[])
         ) t
        group by metric`,
      [from, day, chaves],
    ),
    getIntakes(db, { from, to: day }, now),
    getSupplementChanges(db, { from, to: day }),
  ]);
  const porChave = new Map(linhas.rows.map((l) => [l.metric, l]));
  const metrics: InsightMetric[] = [];
  for (const m of METRICS_CATALOG) {
    const l = porChave.get(m.key);
    if (!l) continue;
    const d = casas(m);
    const r = (v: number): number => Math.round(v * 10 ** d) / 10 ** d;
    metrics.push({
      key: m.key,
      name: (getMetric(m.key) as MetricDef).name_pt,
      unit: m.unit,
      kind: m.kind,
      days_with_data: l.n,
      avg_30d: r(l.avg),
      min_30d: r(l.min),
      max_30d: r(l.max),
      avg_7d: l.avg7 === null ? null : r(l.avg7),
      today: l.today === null ? null : r(l.today),
      sources: l.sources,
    });
  }
  return {
    day,
    window: { from, to: day },
    missing,
    complete: missing.length === 0,
    metrics,
    supplements: {
      adherence_total_pct: intakes.adherence.total_pct,
      by_supplement: intakes.adherence.by_supplement.map((s) => ({
        name: s.name,
        pct: s.pct,
        expected: s.expected,
        taken: s.taken,
      })),
    },
    supplement_changes: changes.changes.map((c) => ({
      supplement: c.supplement,
      change_type: c.change_type,
      field: c.field,
      effective_date: c.effective_date,
      summary_pt: c.summary_pt,
    })),
  };
}
