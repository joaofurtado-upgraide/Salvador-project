// Escolha da fonte por métrica física comparável (D1, ADR 0004). Grava a configuração e recalcula
// os dias afetados a partir dos valores de cada marca já guardados (QR4), sem voltar às APIs.

import { z } from "zod";
import type { Db } from "../db/db.js";
import { runWrite } from "./audit.js";
import { DomainError } from "./errors.js";
import { getMetric, type DefaultSource } from "./metrics-catalog.js";
import { applySourceRule } from "./source-rule.js";
import type { Ctx } from "./types.js";

export const setMetricSourceInput = z.strictObject({
  metric: z
    .string()
    .min(1)
    .describe("Chave da métrica física comparável (de list_metrics), por exemplo hrv."),
  source: z.enum(["average", "whoop", "oura"]).describe("Fonte a usar: average, whoop ou oura."),
});

export interface SetMetricSourceResult {
  metric: string;
  source: DefaultSource;
  previous_source: DefaultSource;
  days_changed: number;
  summary_pt: string;
}

const NOME_FONTE: Record<DefaultSource, string> = {
  average: "a média das duas marcas",
  whoop: "a Whoop",
  oura: "a Oura",
};

interface Guardado {
  day: string;
  value: string | null;
  source_used: string | null;
  divergent: boolean;
  source_values: { whoop: number | null; oura: number | null };
}

/**
 * Trancador consultivo (por transação) das escritas de `daily_metric` que juntam marcas: as
 * sincronizações da Whoop e da Oura (job e backfill) e `set_metric_source`. Evita o "lost update"
 * de ler `source_values`, esperar e gravar o objeto inteiro por cima do de outra marca ("hhmetr").
 */
export const METRIC_MERGE_LOCK_KEY = 0x68686d65;

export function setMetricSource(db: Db, ctx: Ctx, input: unknown): Promise<SetMetricSourceResult> {
  return runWrite(
    db,
    ctx,
    {
      action: "set_metric_source",
      entity: "metric_source_config",
      schema: setMetricSourceInput,
      entityIdOf: (i) => i.metric,
      async run(tx, i) {
        const def = getMetric(i.metric);
        if (!def) {
          throw new DomainError(
            "VALIDATION",
            "Não conheço essa métrica. Vê as chaves em list_metrics.",
          );
        }
        if (def.kind !== "physical" || def.sources.length < 2) {
          throw new DomainError(
            "VALIDATION",
            `${def.name_pt} não admite escolher a fonte: só as medidas físicas que as duas marcas medem. Scores de marca ficam sempre separados.`,
          );
        }
        await tx.query("select pg_advisory_xact_lock($1)", [METRIC_MERGE_LOCK_KEY]);
        const anterior = await tx.query<{ source: DefaultSource }>(
          "select source from factos.metric_source_config where metric = $1 for update",
          [i.metric],
        );
        const previous_source = anterior.rows[0]?.source ?? def.default_source;
        await tx.query(
          `insert into factos.metric_source_config (metric, source) values ($1, $2)
           on conflict (metric) do update set source = excluded.source, updated_at = now()`,
          [i.metric, i.source],
        );
        const dias = await tx.query<Guardado>(
          `select day::text as day, value::text as value, source_used, divergent, source_values
             from factos.daily_metric where metric = $1 for update`,
          [i.metric],
        );
        let days_changed = 0;
        for (const d of dias.rows) {
          const res = applySourceRule(i.metric, d.source_values, i.source);
          if (res.value === null || res.source_used === null) continue;
          if (
            Number(d.value) === res.value &&
            d.source_used === res.source_used &&
            d.divergent === res.divergent
          ) {
            continue;
          }
          await tx.query(
            `update factos.daily_metric
                set value = $3, source_used = $4, origin = $4, divergent = $5
              where day = $1 and metric = $2`,
            [d.day, i.metric, res.value, res.source_used, res.divergent],
          );
          days_changed += 1;
        }
        return {
          result: {
            metric: i.metric,
            source: i.source,
            previous_source,
            days_changed,
            summary_pt:
              `${def.name_pt}: passa a usar ${NOME_FONTE[i.source]}. ` +
              `${days_changed === 0 ? "Nenhum dia mudou." : `Recalculei ${days_changed} dia(s) com os valores já guardados.`}`,
          },
          entityId: i.metric,
          fields: ["source", "daily_metric"],
        };
      },
    },
    input,
  );
}
