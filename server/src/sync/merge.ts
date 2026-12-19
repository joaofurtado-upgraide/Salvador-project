// Junta os valores de uma marca (os desta execução) aos da outra marca já gravados e aplica a regra
// de fonte (QR9). Partilhado pelas sincronizações da Whoop e da Oura.

import type { Db } from "../db/db.js";
import { writeAudit } from "../domain/audit.js";
import { DomainError } from "../domain/errors.js";
import { log } from "../log.js";
import { upsertDailyMetrics, type DailyMetricInput } from "../domain/ingest-sync.js";
import { getMetric, type DefaultSource } from "../domain/metrics-catalog.js";
import { METRIC_MERGE_LOCK_KEY } from "../domain/metric-source.js";
import type { Ctx } from "../domain/types.js";
import { applySourceRule } from "../domain/source-rule.js";
import type { DayValues } from "./normalize-whoop.js";

type Marca = "whoop" | "oura";

interface Existente {
  source_values: { whoop: number | null; oura: number | null };
  raw_sync_ids: string[];
}

/**
 * Junta e grava as métricas de uma marca numa só transação, com o trancador comum a `set_metric_source`:
 * a leitura de `source_values` da outra marca e a escrita não têm outra escrita pelo meio (M2 da
 * revisão final: backfill de uma marca em paralelo com o cron da outra). Devolve as linhas gravadas.
 */
export async function juntarEGravar(
  db: Db,
  ctx: Ctx,
  marca: Marca,
  dias: DayValues[],
): Promise<DailyMetricInput[]> {
  if (dias.length === 0) return [];
  try {
    return await db.transaction(async (tx) => {
      await tx.query("select pg_advisory_xact_lock($1)", [METRIC_MERGE_LOCK_KEY]);
      // Mesma transação para o resto: `transaction` aninhado corre na que já está aberta.
      const interno: Db = { query: (t, p) => tx.query(t, p), transaction: (f) => f(tx) };
      const linhas = await montarLinhas(interno, marca, dias);
      await upsertDailyMetrics(interno, ctx, linhas);
      return linhas;
    });
  } catch (e) {
    // O `runWrite` do upsert audita o erro na transação em que corre, que aqui está abortada (ou é
    // revertida com o erro): a linha perdia-se. Grava-se agora, fora dela, uma só vez.
    try {
      await writeAudit(db, ctx, {
        action: "upsert_daily_metrics",
        entity: "daily_metric",
        fields: [],
        result: e instanceof DomainError ? "rejected" : "error",
      });
    } catch {
      log.error("audit.write_failed", { result: "error" });
    }
    throw e;
  }
}

/**
 * Para cada valor de `marca`: vai buscar o valor da outra marca já gravado (se existir), aplica
 * `applySourceRule` com a fonte configurada em `metric_source_config` (a média só existe quando as
 * duas marcas têm valor) e mantém só as ligações ao bruto da outra marca.
 */
export async function montarLinhas(
  db: Db,
  marca: Marca,
  dias: DayValues[],
): Promise<DailyMetricInput[]> {
  if (dias.length === 0) return [];
  const outra: Marca = marca === "whoop" ? "oura" : "whoop";
  const existentes = await db.query<{ day: string; metric: string } & Existente>(
    `select day::text as day, metric, source_values, raw_sync_ids::text[] as raw_sync_ids
       from factos.daily_metric where day = any($1::date[])`,
    [dias.map((d) => d.day)],
  );
  const porChave = new Map(existentes.rows.map((r) => [`${r.day}|${r.metric}`, r]));
  const idsDaOutra = new Set<number>();
  const todosAntigos = existentes.rows.flatMap((r) => r.raw_sync_ids.map(Number));
  if (todosAntigos.length > 0) {
    const r = await db.query<{ id: string }>(
      "select id::text as id from arquivo.raw_sync where id = any($1::bigint[]) and source = $2",
      [todosAntigos, outra],
    );
    for (const x of r.rows) idsDaOutra.add(Number(x.id));
  }
  const configuradas = await db.query<{ metric: string; source: DefaultSource }>(
    "select metric, source from factos.metric_source_config",
  );
  const fonte = new Map(configuradas.rows.map((r) => [r.metric, r.source]));

  const linhas: DailyMetricInput[] = [];
  for (const d of dias) {
    for (const [metric, valor] of Object.entries(d.values)) {
      const def = getMetric(metric);
      if (!def) continue;
      const antigo = porChave.get(`${d.day}|${metric}`);
      const doutra = antigo?.source_values[outra] ?? null;
      const valores =
        marca === "whoop" ? { whoop: valor, oura: doutra } : { whoop: doutra, oura: valor };
      const res = applySourceRule(metric, valores, fonte.get(metric));
      if (res.value === null || res.source_used === null) continue;
      const guardados =
        doutra === null
          ? []
          : (antigo?.raw_sync_ids ?? []).map(Number).filter((id) => idsDaOutra.has(id));
      linhas.push({
        day: d.day,
        metric,
        value: res.value,
        unit: def.unit,
        source_used: res.source_used,
        source_values: valores,
        divergent: res.divergent,
        raw_sync_ids: [...new Set([...(d.rawIds[metric] ?? []), ...guardados])],
      });
    }
  }
  return linhas;
}
