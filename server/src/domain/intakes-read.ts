// Leitura: tomas de suplementos por dia e bloco, com aderência calculada no SQL.
import { z } from "zod";
import type { Queryable } from "../db/db.js";
import { daysBetween, lisbonParts } from "./time.js";

export const MAX_INTAKE_DAYS = 92;

export const getIntakesInput = z
  .strictObject({
    from: z.iso.date().describe("Primeiro dia, YYYY-MM-DD."),
    to: z.iso.date().describe("Último dia, YYYY-MM-DD (máximo 92 dias de intervalo)."),
  })
  .refine((v) => v.from <= v.to, {
    message: "from tem de ser anterior ou igual a to",
    path: ["to"],
  })
  .refine((v) => daysBetween(v.from, v.to) <= MAX_INTAKE_DAYS, {
    message: "o intervalo máximo é de 92 dias",
    path: ["to"],
  });

export type IntakeStatus = "taken" | "not_taken" | "no_answer" | "pending";

export interface IntakesResult {
  from: string;
  to: string;
  days: Array<{
    day: string;
    blocks: Array<{
      key: string;
      label: string;
      /** Hora do bloco (HH:MM, Lisboa). */
      time: string;
      supplements: Array<{ name: string; status: IntakeStatus }>;
    }>;
  }>;
  adherence: {
    total_pct: number | null;
    expected: number;
    taken: number;
    by_supplement: Array<{
      supplement_id: string;
      name: string;
      pct: number | null;
      expected: number;
      taken: number;
    }>;
  };
}

// Esperado = versão válida nesse dia (e suplemento não parado). Sem linha de toma conta como
// 'pending' se o dia já passou ou, hoje, se a hora do bloco já passou. O futuro não entra.
const ESPERADO = `
  with expected as (
    select d::date as day, s.id as sid, s.name, v.block
      from generate_series($1::date, $2::date, interval '1 day') d
      join factos.supplement_version v
        on v.valid_from <= d::date and (v.valid_to is null or d::date < v.valid_to)
      join factos.supplement s
        on s.id = v.supplement_id and (s.stopped_on is null or d::date < s.stopped_on)
  ), ints as (
    select supplement_id, day, block, status from factos.intake where day between $1 and $2
  ), j as (
    select coalesce(e.day, i.day) as day, coalesce(e.sid, i.supplement_id) as sid,
           coalesce(e.block, i.block) as block, i.status
      from expected e
      full join ints i on i.supplement_id = e.sid and i.day = e.day and i.block = e.block
  ), linhas as (
    select j.day, j.sid, s.name, j.block, b.label_pt, b.sort, b.time,
           coalesce(j.status, 'pending') as status
      from j
      join factos.supplement s on s.id = j.sid
      join factos.supplement_block b on b.key = j.block
     where j.status is not null
        or j.day < $3::date
        or (j.day = $3::date and extract(epoch from b.time) / 60 <= $4::int)
  )`;

export async function getIntakes(
  db: Queryable,
  input: z.output<typeof getIntakesInput>,
  now: Date,
): Promise<IntakesResult> {
  const { day: hoje, minutos } = lisbonParts(now);
  const params = [input.from, input.to, hoje, minutos];
  const [det, agg] = await Promise.all([
    db.query<{
      day: string;
      block: string;
      label_pt: string;
      time: string;
      name: string;
      status: IntakeStatus;
    }>(
      `${ESPERADO}
       select day::text as day, block, label_pt, to_char(time, 'HH24:MI') as time, name, status from linhas
        order by day, sort, name`,
      params,
    ),
    db.query<{
      sid: string | null;
      name: string | null;
      expected: number;
      taken: number;
      pct: number | null;
    }>(
      `${ESPERADO}
       select sid, min(name) as name, count(*)::int as expected,
              (count(*) filter (where status = 'taken'))::int as taken,
              round(100.0 * count(*) filter (where status = 'taken') / nullif(count(*), 0), 1)::float8 as pct
         from linhas group by grouping sets ((sid), ())
        order by name nulls first`,
      params,
    ),
  ]);
  const days: IntakesResult["days"] = [];
  for (const r of det.rows) {
    let d = days[days.length - 1];
    if (d?.day !== r.day) {
      d = { day: r.day, blocks: [] };
      days.push(d);
    }
    let b = d.blocks[d.blocks.length - 1];
    if (b?.key !== r.block) {
      b = { key: r.block, label: r.label_pt, time: r.time, supplements: [] };
      d.blocks.push(b);
    }
    b.supplements.push({ name: r.name, status: r.status });
  }
  const total = agg.rows.find((r) => r.sid === null);
  return {
    from: input.from,
    to: input.to,
    days,
    adherence: {
      total_pct: total?.pct ?? null,
      expected: total?.expected ?? 0,
      taken: total?.taken ?? 0,
      by_supplement: agg.rows
        .filter((r): r is typeof r & { sid: string; name: string } => r.sid !== null)
        .map((r) => ({
          supplement_id: r.sid,
          name: r.name,
          pct: r.pct,
          expected: r.expected,
          taken: r.taken,
        })),
    },
  };
}
