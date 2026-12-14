import { z } from "zod";
import type { Db, Queryable } from "../db/db.js";
import { runWrite } from "./audit.js";
import { lisbonDay } from "./time.js";
import { agora, type Ctx } from "./types.js";

export const saveDailyInsightInput = z.strictObject({
  day: z.iso.date(),
  sentence: z.string().trim().min(1).max(1000),
  model: z.string().trim().min(1).max(200),
  per_metric: z.record(z.string(), z.unknown()).default({}),
  inputs: z.record(z.string(), z.unknown()).default({}),
});

export interface SavedInsight {
  id: string;
  created_at: Date;
}

/** Interpretação da AI: vive em derivados, nunca em factos. */
export function saveDailyInsight(db: Db, ctx: Ctx, input: unknown): Promise<SavedInsight> {
  return runWrite(
    db,
    ctx,
    {
      action: "save_daily_insight",
      entity: "daily_insight",
      schema: saveDailyInsightInput,
      async run(tx, i) {
        const r = await tx.query<SavedInsight>(
          `insert into derivados.daily_insight (day, sentence, per_metric, generated_at, model, inputs)
           values ($1, $2, $3::jsonb, $4, $5, $6::jsonb) returning id, created_at`,
          [
            i.day,
            i.sentence,
            JSON.stringify(i.per_metric),
            agora(ctx),
            i.model,
            JSON.stringify(i.inputs),
          ],
        );
        const linha = r.rows[0] as SavedInsight;
        return {
          result: linha,
          entityId: linha.id,
          fields: ["day", "sentence", "model", "per_metric", "inputs", "generated_at"],
        };
      },
    },
    input,
  );
}

// --- Leitura ---------------------------------------------------------------------------------

export const getDailyInsightInput = z.strictObject({
  date: z.iso.date().optional().describe("Dia, YYYY-MM-DD. Omissão: hoje (Europe/Lisbon)."),
});

export interface DailyInsightView {
  status: "ready" | "pending" | "none";
  /** Dia pedido (hoje, se não foi indicado). */
  requested_day: string;
  /** Dia a que a frase se refere (anterior ao pedido quando `pending`). */
  day: string | null;
  sentence: string | null;
  per_metric: Record<string, unknown> | null;
  generated_at: string | null;
  model: string | null;
  /** Interpretação da AI (derivados), nunca um facto. */
  source: "derivados";
}

interface LinhaInsight {
  day: string;
  sentence: string;
  per_metric: Record<string, unknown>;
  generated_at: Date;
  model: string;
}

/**
 * Linha mais recente de derivados.daily_insight para o dia. Sem ela, `pending` com a frase
 * mais recente de um dia anterior; sem nenhuma, `none`.
 */
export async function getDailyInsight(
  db: Queryable,
  input: z.output<typeof getDailyInsightInput>,
  now: Date,
): Promise<DailyInsightView> {
  const pedido = input.date ?? lisbonDay(now);
  const sel = `select day::text, sentence, per_metric, generated_at, model from derivados.daily_insight`;
  const ordem = `order by generated_at desc, created_at desc limit 1`;
  const exato = await db.query<LinhaInsight>(`${sel} where day = $1 ${ordem}`, [pedido]);
  const pronto = exato.rows[0];
  if (pronto) return vista("ready", pedido, pronto);
  const anterior = await db.query<LinhaInsight>(
    `${sel} where day < $1 order by day desc, generated_at desc, created_at desc limit 1`,
    [pedido],
  );
  const antes = anterior.rows[0];
  return antes ? vista("pending", pedido, antes) : vista("none", pedido, null);
}

function vista(
  status: DailyInsightView["status"],
  pedido: string,
  l: LinhaInsight | null,
): DailyInsightView {
  return {
    status,
    requested_day: pedido,
    day: l?.day ?? null,
    sentence: l?.sentence ?? null,
    per_metric: l?.per_metric ?? null,
    generated_at: l ? new Date(l.generated_at).toISOString() : null,
    model: l?.model ?? null,
    source: "derivados",
  };
}
