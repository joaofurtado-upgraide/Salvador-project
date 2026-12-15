// Ecrã Hoje (E1): frase do dia e 4 cartões de métricas. Variação face à média dos 30 dias
// anteriores calculada no SQL (QR9): o artefacto só apresenta.
import { z } from "zod";
import type { Db, Queryable } from "../db/db.js";
import { runWrite } from "./audit.js";
import { getDailyInsight, type DailyInsightView } from "./insights.js";
import { METRICS_CATALOG, getMetric, type MetricDef } from "./metrics-catalog.js";
import { lisbonDay } from "./time.js";
import type { Ctx } from "./types.js";

export const TODAY_METRICS_KEY = "today_metrics";
export const DEFAULT_TODAY_METRICS = ["whoop_recovery", "sono_duracao", "hrv", "fc_repouso"];
export const TODAY_CARD_COUNT = 4;
const CHAVES = METRICS_CATALOG.map((m) => m.key) as [string, ...string[]];

export const getTodayInput = z.strictObject({
  date: z.iso.date().optional().describe("Dia, YYYY-MM-DD. Omissão: hoje (Europe/Lisbon)."),
});

export const setTodayMetricsInput = z
  .strictObject({
    metrics: z
      .array(z.enum(CHAVES))
      .length(TODAY_CARD_COUNT)
      .describe(
        "Exatamente 4 chaves de métricas diferentes (ver list_metrics), pela ordem dos cartões.",
      ),
  })
  .refine((v) => new Set(v.metrics).size === v.metrics.length, {
    message: "as métricas não podem repetir-se",
    path: ["metrics"],
  });

/** Casas decimais: temperaturas (°C) 2, o resto 1 (como get_metrics). */
const casas = (m: MetricDef): number => (m.unit.includes("°C") ? 2 : 1);

export interface TodayCard {
  key: string;
  name: string;
  unit: string;
  kind: MetricDef["kind"];
  /** Último valor até ao dia pedido, dentro dos últimos 7 dias; nulo sem dados recentes. */
  value: number | null;
  /** Dia (YYYY-MM-DD) a que o valor se refere; pode ser anterior ao dia pedido. */
  value_day: string | null;
  source: "whoop" | "oura" | "average" | null;
  /** Média dos 30 dias anteriores a value_day. */
  avg_30d: number | null;
  /** (valor - média) / média, em %. Nulo sem valor, sem média, com média 0 ou em métricas de desvio. */
  variation_pct: number | null;
  /** valor - média (na unidade da métrica). Nulo sem valor ou sem média; é a variação dos desvios. */
  delta: number | null;
}

export interface TodayView {
  day: string;
  insight: DailyInsightView;
  cards: TodayCard[];
  metrics_customized: boolean;
}

/** Chaves guardadas; só valem se ainda forem 4 chaves distintas do catálogo. */
export async function readTodayMetrics(
  db: Queryable,
): Promise<{ metrics: string[]; customized: boolean }> {
  const r = await db.query<{ value: unknown }>(
    "select value from sistema.preference where key = $1",
    [TODAY_METRICS_KEY],
  );
  const parsed = setTodayMetricsInput.safeParse({ metrics: r.rows[0]?.value });
  return parsed.success
    ? { metrics: parsed.data.metrics, customized: true }
    : { metrics: DEFAULT_TODAY_METRICS, customized: false };
}

interface LinhaCartao {
  metric: string;
  value: number | null;
  value_day: string | null;
  source_used: TodayCard["source"];
  avg_30d: number | null;
  variation_pct: number | null;
  delta: number | null;
}

export async function getToday(
  db: Queryable,
  input: z.output<typeof getTodayInput>,
  now: Date,
): Promise<TodayView> {
  const day = input.date ?? lisbonDay(now);
  const { metrics, customized } = await readTodayMetrics(db);
  const [insight, r] = await Promise.all([
    getDailyInsight(db, { date: day }, now),
    db.query<LinhaCartao>(
      `with k as (select m, dp, dev, o
                    from unnest($1::text[], $3::int[], $4::boolean[]) with ordinality as t(m, dp, dev, o))
       select k.m as metric, round(d.value, k.dp)::float8 as value, d.day::text as value_day,
              d.source_used, round(p.avg, k.dp)::float8 as avg_30d,
              case when not k.dev and d.value is not null and p.avg is not null and p.avg <> 0
                   then round(100 * (d.value - p.avg) / abs(p.avg), 1)::float8 end as variation_pct,
              case when d.value is not null and p.avg is not null
                   then round(d.value - p.avg, k.dp)::float8 end as delta
         from k
         left join lateral (
           select day, value, source_used from factos.daily_metric
            where metric = k.m and value is not null
              and day <= $2::date and day >= $2::date - 7
            order by day desc limit 1
         ) d on true
         left join lateral (
           select avg(value) as avg from factos.daily_metric
            where metric = k.m and value is not null and d.day is not null
              and day >= d.day - 30 and day < d.day
         ) p on true
        order by k.o`,
      [
        metrics,
        day,
        metrics.map((k) => casas(getMetric(k) as MetricDef)),
        metrics.map((k) => (getMetric(k) as MetricDef).deviation === true),
      ],
    ),
  ]);
  const cards = r.rows.map((l): TodayCard => {
    const m = getMetric(l.metric) as MetricDef;
    return {
      key: m.key,
      name: m.name_pt,
      unit: m.unit,
      kind: m.kind,
      value: l.value,
      value_day: l.value_day,
      source: l.source_used,
      avg_30d: l.avg_30d,
      variation_pct: l.variation_pct,
      delta: l.delta,
    };
  });
  return { day, insight, cards, metrics_customized: customized };
}

export interface SetTodayMetricsResult {
  changed: boolean;
  metrics: string[];
  summary_pt: string;
}

export function setTodayMetrics(db: Db, ctx: Ctx, input: unknown): Promise<SetTodayMetricsResult> {
  return runWrite(
    db,
    ctx,
    {
      action: "set_today_metrics",
      entity: "preference",
      schema: setTodayMetricsInput,
      entityIdOf: () => TODAY_METRICS_KEY,
      async run(tx, i) {
        const atual = await tx.query<{ value: unknown }>(
          "select value from sistema.preference where key = $1 for update",
          [TODAY_METRICS_KEY],
        );
        const antes = atual.rows[0]?.value;
        const igual = JSON.stringify(antes) === JSON.stringify(i.metrics);
        const nomes = i.metrics.map((k) => (getMetric(k) as MetricDef).name_pt).join(", ");
        if (igual) {
          return {
            result: {
              changed: false as boolean,
              metrics: i.metrics,
              summary_pt: `O ecrã Hoje já mostra: ${nomes}.`,
            },
            entityId: TODAY_METRICS_KEY,
            fields: [],
          };
        }
        await tx.query(
          `insert into sistema.preference (key, value, updated_at) values ($1, $2::jsonb, now())
           on conflict (key) do update set value = excluded.value, updated_at = now()`,
          [TODAY_METRICS_KEY, JSON.stringify(i.metrics)],
        );
        return {
          result: {
            changed: true,
            metrics: i.metrics,
            summary_pt: `O ecrã Hoje passa a mostrar: ${nomes}.`,
          },
          entityId: TODAY_METRICS_KEY,
          fields: ["value"],
        };
      },
    },
    input,
  );
}
