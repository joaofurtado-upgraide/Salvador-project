// Auditoria sem valores: só a ação, a entidade, o id e os NOMES dos campos gravados.

import { z } from "zod";
import "./zod-locale.js";
import { log } from "../log.js";
import type { Db, Queryable } from "../db/db.js";
import { DomainError } from "./errors.js";
import type { Ctx } from "./types.js";

export interface AuditEntry {
  action: string;
  entity: string;
  entityId?: string | null;
  fields: string[];
  result: "ok" | "error" | "rejected";
}

export async function writeAudit(q: Queryable, ctx: Ctx, e: AuditEntry): Promise<void> {
  await q.query(
    `insert into sistema.audit_log (channel, action, entity, entity_id, fields, result)
     values ($1, $2, $3, $4, $5, $6)`,
    [ctx.channel, e.action, e.entity, e.entityId ?? null, e.fields, e.result],
  );
}

export interface WriteResult<T> {
  result: T;
  entityId: string | null;
  fields: string[];
}

export interface WriteSpec<S extends z.ZodType, T> {
  action: string;
  entity: string;
  schema: S;
  /** Id da entidade conhecido antes de correr (para auditar rejeições). */
  entityIdOf?: (input: z.output<S>) => string | null;
  /**
   * Não grava a linha `ok` (só para batimentos que correm de 15 em 15 minutos e encheriam o
   * audit_log). Falhas e rejeições continuam auditadas.
   */
  skipOkAudit?: boolean;
  run: (tx: Queryable, input: z.output<S>) => Promise<WriteResult<T>>;
}

function mensagemValidacao(error: z.ZodError): string {
  const partes = error.issues.map((i) => {
    const campo = i.path.length > 0 ? `${i.path.join(".")}: ` : "";
    return `${campo}${i.message}`;
  });
  return `Dados inválidos. ${partes.join("; ")}`;
}

/**
 * Corre um caso de uso de escrita: valida a entrada, abre uma transação, executa e escreve
 * a linha de auditoria na mesma transação. Num DomainError, a transação é revertida e grava-se
 * uma linha 'rejected' à parte.
 */
export async function runWrite<S extends z.ZodType, T>(
  db: Db,
  ctx: Ctx,
  spec: WriteSpec<S, T>,
  rawInput: unknown,
): Promise<T> {
  let entityId: string | null = null;
  try {
    const parsed = spec.schema.safeParse(rawInput);
    if (!parsed.success) throw new DomainError("VALIDATION", mensagemValidacao(parsed.error));
    const input = parsed.data;
    entityId = spec.entityIdOf?.(input) ?? null;
    return await db.transaction(async (tx) => {
      const r = await spec.run(tx, input);
      if (!spec.skipOkAudit) {
        await writeAudit(tx, ctx, {
          action: spec.action,
          entity: spec.entity,
          entityId: r.entityId,
          fields: r.fields,
          result: "ok",
        });
      }
      return r.result;
    });
  } catch (e) {
    const rejeitado = e instanceof DomainError;
    try {
      await writeAudit(db, ctx, {
        action: spec.action,
        entity: spec.entity,
        entityId,
        fields: [],
        result: rejeitado ? "rejected" : "error",
      });
    } catch {
      log.error("audit.write_failed", { result: "error" });
    }
    throw e;
  }
}
