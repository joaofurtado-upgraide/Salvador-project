import { z } from "zod";
import type { Db } from "../db/db.js";
import { runWrite } from "./audit.js";
import type { Ctx } from "./types.js";
import { agora } from "./types.js";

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
