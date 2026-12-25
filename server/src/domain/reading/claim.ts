// Quem lê o quê: lease de 10 minutos em sistema.document_read, `for update skip locked`,
// no máximo 4 em paralelo. Um lote só é lido 2 minutos depois da última página.
import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { Db, Queryable } from "../../db/db.js";
import { runWrite } from "../audit.js";
import type { Ctx } from "../types.js";
import { agora } from "../types.js";

export const MAX_PARALLEL_READS = 4;
export const MAX_READ_ATTEMPTS = 3;
export const LEASE_MINUTES = 15;
export const BATCH_QUIET_MINUTES = 2;

/** Códigos de erro em que repetir não adianta. */
const NAO_REPETIR = ["pdf_password", "llm_max_tokens"];

const CANDIDATOS = `
  select s.document_id
    from factos.document_status s
    join arquivo.document d on d.id = s.document_id
    left join sistema.document_read r on r.document_id = s.document_id
   where d.batch_primary_id is null
     and (s.status = 'unread'
          or (s.status = 'read_error' and coalesce(s.read_error_code, '') <> all ($4::text[])))
     and (r.document_id is null
          or (r.attempts < $5
              and (r.finished_at is not null or r.started_at < $1::timestamptz - ($6 || ' minutes')::interval)))
     and (d.batch_id is null
          or greatest(d.received_at,
                      coalesce((select max(p.received_at) from arquivo.document p
                                 where p.batch_primary_id = d.id), d.received_at))
             <= $1::timestamptz - ($7 || ' minutes')::interval)
     and ($2::uuid is null or s.document_id = $2)
   order by d.received_at, d.id
   limit $3`;

const claimInput = z.strictObject({
  document_id: z.uuid().optional(),
  limit: z.number().int().min(1).max(MAX_PARALLEL_READS),
});

function parametros(now: Date, documentId: string | null, limit: number): unknown[] {
  return [
    now.toISOString(),
    documentId,
    limit,
    NAO_REPETIR,
    MAX_READ_ATTEMPTS,
    String(LEASE_MINUTES),
    String(BATCH_QUIET_MINUTES),
  ];
}

/**
 * Reclama documentos por ler (ou a repetir). Devolve os ids reclamados; quem os reclama tem de
 * chamar recordReading ou recordReadError no fim (isso fecha o lease).
 */
export interface ReadClaim {
  document_id: string;
  /** Prova de que esta tentativa tem o lease (recordReading/recordReadError exigem-no). */
  lease_token: string;
}

/**
 * Upsert condicional do lease: só ganha quem o apanha livre (nunca lido, terminado ou expirado).
 * Dois reclamantes em simultâneo: o segundo espera pelo primeiro e a condição já não se cumpre.
 */
export async function tryLease(
  tx: Queryable,
  documentId: string,
  now: Date,
): Promise<string | null> {
  const token = randomUUID();
  const r = await tx.query<{ lease_token: string }>(
    `insert into sistema.document_read (document_id, started_at, attempts, lease_token)
     values ($1, $2, 1, $3)
     on conflict (document_id) do update
       set started_at = excluded.started_at,
           attempts = sistema.document_read.attempts + 1,
           finished_at = null,
           lease_token = excluded.lease_token
     where sistema.document_read.attempts < $4
       and (sistema.document_read.finished_at is not null
            or sistema.document_read.started_at < $2::timestamptz - ($5 || ' minutes')::interval)
     returning lease_token`,
    [documentId, now.toISOString(), token, MAX_READ_ATTEMPTS, String(LEASE_MINUTES)],
  );
  return r.rows[0]?.lease_token ?? null;
}

export async function claimReads(
  db: Db,
  ctx: Ctx,
  input: { document_id?: string; limit?: number } = {},
): Promise<ReadClaim[]> {
  const limit = input.limit ?? MAX_PARALLEL_READS;
  const agoraD = agora(ctx);
  // Verificação barata e sem auditoria: o job corre de 15 em 15 minutos e quase nunca há nada.
  const previa = await db.query(CANDIDATOS, parametros(agoraD, input.document_id ?? null, limit));
  if (previa.rowCount === 0) return [];
  return runWrite(
    db,
    ctx,
    {
      action: "claim_reads",
      entity: "document",
      schema: claimInput,
      async run(tx, i) {
        // O mesmo SELECT, agora com bloqueio de linhas: outro job a tentar o mesmo salta-as.
        const r = await tx.query<{ document_id: string }>(
          `${CANDIDATOS} for update of s skip locked`,
          parametros(agoraD, i.document_id ?? null, i.limit),
        );
        const ganhos: ReadClaim[] = [];
        for (const x of r.rows) {
          const token = await tryLease(tx, x.document_id, agoraD);
          if (token) ganhos.push({ document_id: x.document_id, lease_token: token });
        }
        return {
          result: ganhos,
          entityId: ganhos.length === 1 ? (ganhos[0]?.document_id ?? null) : null,
          fields: ["document_read"],
        };
      },
    },
    { ...(input.document_id ? { document_id: input.document_id } : {}), limit },
  );
}

const ABANDONADOS = `r.document_id = s.document_id
  and s.status in ('unread', 'read_error')
  and r.attempts >= $2
  and r.finished_at is null
  and r.started_at < $1::timestamptz - ($3 || ' minutes')::interval
  and s.read_error_code is distinct from 'read_abandoned'`;

/**
 * Documentos que esgotaram as tentativas e cujo último lease expirou sem resultado (o processo
 * morreu a meio) ficariam 'unread' para sempre: passam a 'read_error' com `read_abandoned`.
 * Um só UPDATE guardado: nunca toca em quem tem lease válido, já terminou ou mudou de estado.
 */
export async function abandonStuckReads(db: Db, ctx: Ctx): Promise<number> {
  const agoraD = agora(ctx);
  const params = [agoraD.toISOString(), MAX_READ_ATTEMPTS, String(LEASE_MINUTES)];
  // Verificação barata e sem auditoria: quase todas as janelas não têm nada para abandonar.
  const previa = await db.query(
    `select 1 from factos.document_status s
       join sistema.document_read r on r.document_id = s.document_id
      where ${ABANDONADOS} limit 1`,
    params,
  );
  if (previa.rowCount === 0) return 0;
  return runWrite(
    db,
    ctx,
    {
      action: "abandon_stuck_reads",
      entity: "document",
      schema: z.strictObject({}),
      async run(tx) {
        const r = await tx.query(
          `update factos.document_status s
              set status = 'read_error', read_error_code = 'read_abandoned', updated_at = now()
             from sistema.document_read r
            where ${ABANDONADOS}`,
          params,
        );
        return {
          result: r.rowCount ?? 0,
          entityId: null,
          fields: r.rowCount ? ["status", "read_error_code"] : [],
        };
      },
    },
    {},
  );
}
