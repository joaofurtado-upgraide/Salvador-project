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
  prompt_version: z.string().trim().min(1).max(100).optional(),
  usage: z
    .strictObject({ input_tokens: z.number().int(), output_tokens: z.number().int() })
    .optional(),
  /** Custo em USD (QR12); nulo quando o preço do modelo é desconhecido. */
  cost_usd: z.number().min(0).nullable().optional(),
  /** Métricas do ecrã Hoje que faltavam quando a frase foi gerada. */
  missing: z.array(z.string()).default([]),
});

/** Já há frase para o dia (índice único): quem chama trata como "já feito". */
export class InsightExistsError extends Error {
  readonly code = "insight_exists";
  constructor() {
    super("insight_exists");
    this.name = "InsightExistsError";
  }
}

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
          `insert into derivados.daily_insight (day, sentence, per_metric, generated_at, model, inputs,
                                             prompt_version, usage, cost_usd, missing)
           values ($1, $2, $3::jsonb, $4, $5, $6::jsonb, $7, $8::jsonb, $9, $10::jsonb)
           on conflict (day) do nothing
           returning id, created_at`,
          [
            i.day,
            i.sentence,
            JSON.stringify(i.per_metric),
            agora(ctx),
            i.model,
            JSON.stringify(i.inputs),
            i.prompt_version ?? null,
            i.usage ? JSON.stringify(i.usage) : null,
            i.cost_usd ?? null,
            JSON.stringify(i.missing),
          ],
        );
        const linha = r.rows[0];
        // Já existe frase deste dia (outra execução ganhou): nada é gravado.
        if (!linha) throw new InsightExistsError();
        return {
          result: linha,
          entityId: linha.id,
          fields: [
            "day",
            "sentence",
            "model",
            "per_metric",
            "inputs",
            "generated_at",
            "prompt_version",
            "usage",
            "cost_usd",
            "missing",
          ],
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

// --- Custo (QR12) -----------------------------------------------------------------------------

export interface InsightCostDay {
  day: string;
  /** Total do dia: frase gravada + tentativas falhadas. Nulo se nenhum preço era conhecido. */
  cost_usd: number | null;
  /** Só a frase gravada (nulo se o dia só teve falhas). */
  insight_cost_usd: number | null;
  /** Só as tentativas falhadas (job_run em erro). */
  failed_cost_usd: number;
  failed_runs: number;
  input_tokens: number;
  output_tokens: number;
  model: string | null;
  prompt_version: string | null;
}

/** Custo da frase do dia por dia (inclui as falhas), do mais recente para o mais antigo. */
export async function listInsightCosts(
  db: Queryable,
  from: string,
  to: string,
): Promise<InsightCostDay[]> {
  const r = await db.query<InsightCostDay>(
    `with i as (
       select day, cost_usd, usage, model, prompt_version from derivados.daily_insight
        where day between $1 and $2
     ), f as (
       select day, count(*)::int as n,
              sum((details->>'cost_usd')::numeric) as cost,
              coalesce(sum((details->>'input_tokens')::int), 0) as tin,
              coalesce(sum((details->>'output_tokens')::int), 0) as tout
         from sistema.job_run
        where job = 'daily_insight' and status = 'error' and details is not null
          and day between $1 and $2
        group by day
     )
     select coalesce(i.day, f.day)::text as day,
            case when i.cost_usd is null and f.cost is null then null
                 else (coalesce(i.cost_usd, 0) + coalesce(f.cost, 0))::float8 end as cost_usd,
            i.cost_usd::float8 as insight_cost_usd,
            coalesce(f.cost, 0)::float8 as failed_cost_usd,
            coalesce(f.n, 0) as failed_runs,
            (coalesce((i.usage->>'input_tokens')::int, 0) + coalesce(f.tin, 0))::int as input_tokens,
            (coalesce((i.usage->>'output_tokens')::int, 0) + coalesce(f.tout, 0))::int as output_tokens,
            i.model, i.prompt_version
       from i full join f on f.day = i.day
      order by 1 desc`,
    [from, to],
  );
  return r.rows;
}
