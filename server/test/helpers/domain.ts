import { createHash } from "node:crypto";
import pg from "pg";
import { RetryingPool } from "./retrying-pool.js";
import { createDb, type Db } from "../../src/db/db.js";
import type { Ctx } from "../../src/domain/types.js";

export const AGORA = new Date("2026-12-14T10:00:00.000Z");
export const ctx: Ctx = { channel: "mcp", now: AGORA };

/** Db da aplicação (hh_app), para exercitar as permissões reais. */
export function openAppDb(appUrl: string): { db: Db; pool: pg.Pool } {
  const pool = new RetryingPool({ connectionString: appUrl, max: 4 });
  return { db: createDb(pool), pool };
}

/** Insere um documento fictício em arquivo.document e devolve o id. */
export async function insertDocument(db: Db, nome = "analise-ficticia.pdf"): Promise<string> {
  const sha = createHash("sha256").update(`${nome}-${Math.random()}`).digest("hex");
  const r = await db.query<{ id: string }>(
    `insert into arquivo.document (sha256, storage_driver, filename, origin)
     values ($1, 'seed', $2, 'seed') returning id`,
    [sha, nome],
  );
  return (r.rows[0] as { id: string }).id;
}

export async function contar(db: Db, tabela: string): Promise<number> {
  const r = await db.query<{ n: string }>(`select count(*)::text as n from ${tabela}`);
  return Number((r.rows[0] as { n: string }).n);
}

export const TABELAS_FACTOS = [
  "factos.measurement",
  "factos.lab_marker",
  "factos.document_status",
  "factos.daily_metric",
  "factos.medication",
  "factos.supplement",
];

export async function contagensFactos(db: Db): Promise<number[]> {
  const r: number[] = [];
  for (const t of TABELAS_FACTOS) r.push(await contar(db, t));
  return r;
}
