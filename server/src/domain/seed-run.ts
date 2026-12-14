// Registo do que o gerador já carregou (sistema.seed_run) e deteção de dados de outra origem.

import { z } from "zod";
import type { Db } from "../db/db.js";
import { runWrite } from "./audit.js";
import type { Ctx } from "./types.js";

export interface SeedRunRow {
  seed: string;
  anchor_date: string;
  generator_version: string;
}

export interface SeedState {
  runs: SeedRunRow[];
  /** Há dados nas tabelas de utilizador (independentemente de terem vindo do seed). */
  hasData: boolean;
  /** Há auditoria do canal 'seed': um carregamento anterior começou (e pode ter ficado a meio). */
  hasSeedAudit: boolean;
}

const TABELAS_COM_DADOS = [
  "arquivo.raw_sync",
  "arquivo.document",
  "arquivo.note",
  "factos.daily_metric",
  "factos.workout",
  "factos.supplement",
  "factos.measurement",
  "factos.profile",
  "factos.medication",
  "factos.doctor",
];

export async function getSeedState(db: Db): Promise<SeedState> {
  const runs = await db.query<SeedRunRow>(
    `select seed, to_char(anchor_date, 'YYYY-MM-DD') as anchor_date, generator_version
       from sistema.seed_run order by created_at`,
  );
  const existe = TABELAS_COM_DADOS.map((t) => `exists (select 1 from ${t})`).join(" or ");
  const r = await db.query<{ tem: boolean }>(`select (${existe}) as tem`);
  const a = await db.query<{ tem: boolean }>(
    "select exists (select 1 from sistema.audit_log where channel = 'seed') as tem",
  );
  return {
    runs: runs.rows,
    hasData: r.rows[0]?.tem === true,
    hasSeedAudit: a.rows[0]?.tem === true,
  };
}

export const seedRunInput = z.strictObject({
  seed: z.string().min(1),
  anchor_date: z.iso.date(),
  generator_version: z.string().min(1),
});

/** Marca o carregamento como concluído. */
export function recordSeedRun(
  db: Db,
  ctx: Ctx,
  input: z.input<typeof seedRunInput>,
): Promise<void> {
  return runWrite(
    db,
    ctx,
    {
      action: "record_seed_run",
      entity: "seed_run",
      schema: seedRunInput,
      async run(tx, i) {
        await tx.query(
          "insert into sistema.seed_run (seed, anchor_date, generator_version) values ($1, $2, $3)",
          [i.seed, i.anchor_date, i.generator_version],
        );
        return {
          result: undefined,
          entityId: null,
          fields: ["seed", "anchor_date", "generator_version"],
        };
      },
    },
    input,
  );
}
