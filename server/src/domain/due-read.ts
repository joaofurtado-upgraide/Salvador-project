// Leitura do estado de que o cálculo de "o que há para tomar" precisa (ver due.ts).
import type { Queryable } from "../db/db.js";
import type { DueBlock, DueIntake, DuePrompt, DueSupplement } from "./due.js";

export interface DueState {
  blocks: DueBlock[];
  supplements: DueSupplement[];
  intakes: DueIntake[];
  prompts: DuePrompt[];
}

/** Versões válidas em `dia` (valid_from <= dia < valid_to; suplemento parado só até stopped_on). */
export async function loadDueState(db: Queryable, dia: string): Promise<DueState> {
  const [blocos, sups, tomas, avisos] = await Promise.all([
    db.query<{ key: string; label_pt: string; minutes: number }>(
      `select key, label_pt, (extract(epoch from time) / 60)::int as minutes
         from factos.supplement_block order by sort`,
    ),
    db.query<DueSupplement>(
      `select s.id, s.name, v.dose, v.block, v.reminder_delay_min
         from factos.supplement s
         join factos.supplement_version v on v.supplement_id = s.id
          and v.valid_from <= $1::date and (v.valid_to is null or $1::date < v.valid_to)
        where s.stopped_on is null or $1::date < s.stopped_on
        order by s.name`,
      [dia],
    ),
    db.query<DueIntake>(
      "select supplement_id, block, status from factos.intake where day = $1::date",
      [dia],
    ),
    db.query<{
      prompt_id: string;
      block: string;
      source: "auto" | "manual";
      issued_at: Date;
      issued_hour: number | null;
      answer: "taken" | "not_taken" | null;
      supplement_ids: string[];
    }>(
      `select prompt_id, block, source, issued_at, issued_hour, answer, supplement_ids::text[] as supplement_ids
         from sistema.reminder_prompt where day = $1::date`,
      [dia],
    ),
  ]);
  return {
    blocks: blocos.rows.map((b) => ({ key: b.key, label: b.label_pt, minutes: b.minutes })),
    supplements: sups.rows,
    intakes: tomas.rows,
    prompts: avisos.rows.map((p) => ({
      prompt_id: p.prompt_id,
      block: p.block,
      source: p.source,
      issued_at: p.issued_at,
      // Avisos antigos sem hora gravada: a hora de emissão, em UTC, é a melhor aproximação.
      issued_hour: p.issued_hour ?? p.issued_at.getUTCHours(),
      answer: p.answer,
      supplement_ids: p.supplement_ids,
    })),
  };
}
