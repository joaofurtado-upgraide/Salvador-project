// Leitura: suplementos ativos por bloco e histórico de mudanças.
import { z } from "zod";
import type { Queryable } from "../db/db.js";
import { fitToBudget } from "./budget.js";
import { summarizeSupplementChange, type SupplementChangeRow } from "./supplement-summary.js";
import { lisbonDay } from "./time.js";

export const getSupplementsInput = z.strictObject({
  include_stopped: z
    .boolean()
    .default(false)
    .describe("Incluir também os suplementos parados. Omissão: false."),
  date: z.iso.date().optional().describe("Dia a consultar, YYYY-MM-DD. Omissão: hoje."),
});

export interface SupplementItem {
  id: string;
  name: string;
  dose: string;
  form: string | null;
  with_food: boolean | null;
  reminder_delay_min: number;
  reason: string | null;
  started_on: string;
  version_valid_from: string;
}

export interface SupplementsResult {
  date: string;
  blocks: Array<{ key: string; label: string; time: string; supplements: SupplementItem[] }>;
  stopped?: Array<{ id: string; name: string; reason: string | null; stopped_on: string }>;
}

export async function getSupplements(
  db: Queryable,
  input: z.output<typeof getSupplementsInput>,
  now: Date,
): Promise<SupplementsResult> {
  const date = input.date ?? lisbonDay(now);
  const [blocos, ativos] = await Promise.all([
    db.query<{ key: string; label: string; time: string }>(
      `select key, label_pt as label, to_char(time, 'HH24:MI') as time
         from factos.supplement_block order by sort`,
    ),
    db.query<SupplementItem & { block: string }>(
      `select s.id, s.name, v.dose, v.form, v.with_food, v.reminder_delay_min, s.reason,
              s.started_on::text as started_on, v.valid_from::text as version_valid_from, v.block
         from factos.supplement s
         join factos.supplement_version v on v.supplement_id = s.id
        where v.valid_from <= $1::date and (v.valid_to is null or $1::date < v.valid_to)
          and (s.stopped_on is null or $1::date < s.stopped_on)
        order by s.name`,
      [date],
    ),
  ]);
  const out: SupplementsResult = {
    date,
    blocks: blocos.rows.map((b) => ({
      ...b,
      supplements: ativos.rows
        .filter((a) => a.block === b.key)
        .map((a) => ({
          id: a.id,
          name: a.name,
          dose: a.dose,
          form: a.form,
          with_food: a.with_food,
          reminder_delay_min: a.reminder_delay_min,
          reason: a.reason,
          started_on: a.started_on,
          version_valid_from: a.version_valid_from,
        })),
    })),
  };
  if (input.include_stopped) {
    const r = await db.query<NonNullable<SupplementsResult["stopped"]>[number]>(
      `select id, name, reason, stopped_on::text as stopped_on
         from factos.supplement where stopped_on is not null and stopped_on <= $1::date
        order by stopped_on, name`,
      [date],
    );
    out.stopped = r.rows;
  }
  return out;
}

const MAX_CHANGES = 250;

export const getSupplementChangesInput = z
  .strictObject({
    from: z.iso.date().optional().describe("Mudanças efetivas a partir de, YYYY-MM-DD."),
    to: z.iso.date().optional().describe("Mudanças efetivas até, YYYY-MM-DD."),
    supplement_id: z.uuid().optional().describe("Só as mudanças deste suplemento."),
  })
  .refine((v) => !v.from || !v.to || v.from <= v.to, {
    message: "from tem de ser anterior ou igual a to",
    path: ["to"],
  });

export interface SupplementChangeItem {
  supplement_id: string;
  supplement: string;
  change_type: SupplementChangeRow["change_type"];
  field: string | null;
  before: Record<string, unknown> | null;
  after: Record<string, unknown> | null;
  effective_date: string;
  recorded_at: string;
  origin: string;
  summary_pt: string;
}

/**
 * `opcoes.maxRows` (só o dossiê, nunca as ferramentas MCP): limite próprio de linhas e sem o
 * orçamento de tamanho da resposta (QR7); `truncated` diz se ainda assim houve corte.
 */
export async function getSupplementChanges(
  db: Queryable,
  input: z.output<typeof getSupplementChangesInput>,
  opcoes?: { maxRows: number },
): Promise<{ count: number; changes: SupplementChangeItem[]; truncated: boolean }> {
  const limite = opcoes?.maxRows ?? MAX_CHANGES;
  const [mudancas, blocos] = await Promise.all([
    db.query<
      Omit<SupplementChangeItem, "summary_pt" | "recorded_at" | "supplement"> & {
        name: string;
        recorded_at: Date;
      }
    >(
      `select c.supplement_id, s.name, c.change_type, c.field, c.before, c.after,
              c.effective_date::text as effective_date, c.recorded_at, c.origin
         from factos.supplement_change c join factos.supplement s on s.id = c.supplement_id
        where ($1::date is null or c.effective_date >= $1)
          and ($2::date is null or c.effective_date <= $2)
          and ($3::uuid is null or c.supplement_id = $3)
        order by c.effective_date desc, s.name desc, c.recorded_at desc, c.id desc
        limit ${limite + 1}`,
      [input.from ?? null, input.to ?? null, input.supplement_id ?? null],
    ),
    db.query<{ key: string; label_pt: string }>(
      "select key, label_pt from factos.supplement_block",
    ),
  ]);
  const etiquetas = new Map(blocos.rows.map((b) => [b.key, b.label_pt]));
  // A consulta vem da mais recente para a mais antiga: ao cortar perdem-se as mais antigas.
  const todas = mudancas.rows.slice(0, limite).map(({ name, recorded_at, ...c }) => ({
    ...c,
    supplement: name,
    recorded_at: recorded_at.toISOString(),
    summary_pt: summarizeSupplementChange(
      {
        supplement: name,
        change_type: c.change_type,
        field: c.field,
        before: c.before,
        after: c.after,
      },
      etiquetas,
    ),
  }));
  // QR7: além do limite de linhas, corta pelo tamanho serializado (notas e valores longos).
  const { kept, cut } = opcoes
    ? { kept: todas, cut: false }
    : fitToBudget(todas, (cs) => ({
        count: cs.length,
        changes: cs,
        truncated: true,
      }));
  const changes = kept.reverse();
  const truncated = cut || mudancas.rows.length > limite;
  return { count: changes.length, changes, truncated };
}
