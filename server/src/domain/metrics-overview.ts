// Leitura: catálogo de métricas com a fonte configurada e o intervalo de dados existente.
import type { Queryable } from "../db/db.js";
import { METRICS_CATALOG, type MetricKind } from "./metrics-catalog.js";

export interface MetricOverview {
  key: string;
  name: string;
  unit: string;
  kind: MetricKind;
  source_rule: string;
  available_from: string | null;
  available_to: string | null;
  today_card: boolean;
}

export async function listMetricsOverview(db: Queryable): Promise<MetricOverview[]> {
  const configuradas = await db.query<{ metric: string; source: string }>(
    "select metric, source from factos.metric_source_config",
  );
  const intervalos = await db.query<{ metric: string; de: string; ate: string }>(
    `select metric, min(day)::text as de, max(day)::text as ate
       from factos.daily_metric group by metric`,
  );
  const fonte = new Map(configuradas.rows.map((r) => [r.metric, r.source]));
  const dias = new Map(intervalos.rows.map((r) => [r.metric, r]));
  return METRICS_CATALOG.map((m) => ({
    key: m.key,
    name: m.name_pt,
    unit: m.unit,
    kind: m.kind,
    source_rule: fonte.get(m.key) ?? m.default_source,
    available_from: dias.get(m.key)?.de ?? null,
    available_to: dias.get(m.key)?.ate ?? null,
    today_card: m.today_card,
  }));
}
