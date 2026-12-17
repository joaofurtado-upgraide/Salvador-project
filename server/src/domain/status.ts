// Leitura: estado do sistema (ligações Whoop/Oura, Atalhos, documentos, tarefas).
import { z } from "zod";
import type { Queryable } from "../db/db.js";
import { lisbonParts } from "./time.js";

export const getStatusInput = z.strictObject({});

const TRES_HORAS_MS = 3 * 3_600_000;

/**
 * Os Atalhos estão "parados" quando a hora local está entre 07:00 e 23:00 e passaram mais de 3 h
 * desde o último pedido, ou nunca houve pedido.
 */
export function shortcutsStale(now: Date, lastSeen: Date | null): boolean {
  const { minutos } = lisbonParts(now);
  if (minutos < 7 * 60 || minutos >= 23 * 60) return false;
  return lastSeen === null || now.getTime() - lastSeen.getTime() > TRES_HORAS_MS;
}

export interface BrandStatus {
  /** `needs_relogin`: avisar que é preciso voltar a ligar (oauth:connect). `not_connected`: nunca ligada. */
  connection: "connected" | "needs_relogin" | "disconnected" | "not_connected" | "disabled";
  /** Só quando `connection` é `disabled`: a marca foi desligada por configuração. */
  note?: string;
  last_sync_at: string | null;
  last_day_with_data: string | null;
}

export interface StatusResult {
  whoop: BrandStatus;
  oura: BrandStatus;
  shortcuts: { last_seen_at: string | null; stale: boolean };
  documents: { unread: number; pending: number; read_error: number };
  jobs: Array<{ job: string; status: string; started_at: string }>;
}

const iso = (d: Date | null | undefined): string | null => (d ? d.toISOString() : null);

async function marca(db: Queryable, brand: "whoop" | "oura"): Promise<BrandStatus> {
  const [tok, sync, dia] = await Promise.all([
    db.query<{ status: "connected" | "needs_relogin" | "disconnected" }>(
      "select status from sistema.connection where brand = $1",
      [brand],
    ),
    db.query<{ t: Date | null }>(
      "select max(fetched_at) as t from arquivo.raw_sync where source = $1",
      [brand],
    ),
    db.query<{ d: string | null }>(
      `select max(day)::text as d from factos.daily_metric
        where (source_values->>$1) is not null`,
      [brand],
    ),
  ]);
  return {
    connection: tok.rows[0]?.status ?? "not_connected",
    last_sync_at: iso(sync.rows[0]?.t),
    last_day_with_data: dia.rows[0]?.d ?? null,
  };
}

export async function getStatus(
  db: Queryable,
  _input: z.output<typeof getStatusInput>,
  now: Date,
  opts: { ouraEnabled?: boolean } = {},
): Promise<StatusResult> {
  const [whoop, oura, hb, docs, jobs] = await Promise.all([
    marca(db, "whoop"),
    marca(db, "oura"),
    db.query<{ t: Date }>(
      "select last_seen_at as t from sistema.client_heartbeat where client = 'shortcuts'",
    ),
    db.query<{ status: string; n: number }>(
      `select status, count(*)::int as n from factos.document_status
        where status in ('unread', 'pending', 'read_error') group by status`,
    ),
    db.query<{ job: string; status: string; started_at: Date }>(
      `select distinct on (job) job, status, started_at from sistema.job_run
        order by job, started_at desc, id`,
    ),
  ]);
  // Interruptor de emergência (OURA_ENABLED=false): a Oura não sincroniza; o que já está gravado fica.
  const ouraFinal: BrandStatus =
    opts.ouraEnabled === false ? { ...oura, connection: "disabled", note: "Oura desligada" } : oura;
  const visto = hb.rows[0]?.t ?? null;
  const n = (s: string) => docs.rows.find((r) => r.status === s)?.n ?? 0;
  return {
    whoop,
    oura: ouraFinal,
    shortcuts: { last_seen_at: iso(visto), stale: shortcutsStale(now, visto) },
    documents: { unread: n("unread"), pending: n("pending"), read_error: n("read_error") },
    jobs: jobs.rows.map((j) => ({
      job: j.job,
      status: j.status,
      started_at: j.started_at.toISOString(),
    })),
  };
}
