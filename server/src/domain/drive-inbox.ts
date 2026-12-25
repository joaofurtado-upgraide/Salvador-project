// Pasta `Entrada` do Drive partilhado (INF-8). A cada execução do job:
// 1. lê o `changes.list` desde o último token (guardado em sistema.drive_inbox_state), ou, sem token
//    (primeira vez ou token caducado), guarda um token novo e lista a pasta;
// 2. repõe os originais que alguém mandou para o lixo (e audita);
// 3. põe os ficheiros novos da `Entrada` numa fila (sistema.drive_inbox_file) e guarda o token;
// 4. passa cada ficheiro da fila por `ingestOriginal`, como o upload (SHA-256, duplicados, gravação em
//    Originais/AAAA/<sha256>) e manda-o para o lixo do Drive, ou seja, sai da `Entrada`.
// Duplicado (os bytes já existem pelo SHA-256): não cria outro documento, regista-o e sai da `Entrada`.
// Falha: o ficheiro fica na `Entrada` e é tentado de novo até MAX_INBOX_ATTEMPTS vezes (um erro de
// validação, como um tipo não suportado, não se repete). Nada aqui leva nomes de ficheiros a logs.
import { z } from "zod";
import type { Db } from "../db/db.js";
import { errorCode, log } from "../log.js";
import {
  fingerprintOf,
  isFolder,
  isGoogleNative,
  type DriveInbox,
  type InboxFile,
} from "../store/drive-inbox.js";
import { MAX_ORIGINAL_BYTES, StoreError, type OriginalStore } from "../store/original-store.js";
import { runWrite } from "./audit.js";
import { DomainError } from "./errors.js";
import { ingestOriginal } from "./originals.js";
import type { Ctx } from "./types.js";

/** Tentativas por ficheiro (como o `index_archive`): depois disso fica na `Entrada`, sem mais tentativas. */
export const MAX_INBOX_ATTEMPTS = 3;
/** Falhas seguidas ao repor um original: à quinta fica `failed` (aparece no get_status) e deixa de se tentar. */
export const MAX_RESTORE_ATTEMPTS = 5;
/** Reposições tratadas por execução (o resto fica para a janela seguinte). */
export const MAX_RESTORES_PER_RUN = 25;
/** Ficheiros tratados por execução (o resto fica para a janela seguinte). */
const MAX_FILES_PER_RUN = 25;
/** Chave do advisory lock que impede duas execuções em paralelo. */
export const INBOX_LOCK_KEY = 7_310_004;

export interface DriveInboxDeps {
  db: Db;
  inbox: DriveInbox;
  store: OriginalStore;
  ctx?: Ctx;
  /** Pára de tratar ficheiros (falta de orçamento de tempo). */
  shouldStop?: () => boolean;
}

export interface DriveInboxResult {
  status: "done" | "locked";
  ingested: number;
  duplicates: number;
  failed: number;
  restored: number;
  /** Reposições que falharam (ficam na fila e repetem-se na janela seguinte). */
  restoreFailed: number;
  /** Originais no lixo que já não existem no Drive (não há o que repor). */
  missing: number;
  /** O token de página caducou ou não existia: recomeçou-se pela listagem da pasta. */
  restarted: boolean;
  /** Ficheiros por tratar (com tentativas por gastar). */
  pending: number;
}

const VAZIO: DriveInboxResult = {
  status: "locked",
  ingested: 0,
  duplicates: 0,
  failed: 0,
  restored: 0,
  restoreFailed: 0,
  missing: 0,
  restarted: false,
  pending: 0,
};

// --- escritas (todas por runWrite) ---

const syncInput = z.strictObject({
  next_token: z.string().min(1).max(500),
  files: z.array(
    z.strictObject({
      id: z.string().min(1).max(200),
      fingerprint: z.string().max(200).nullable(),
    }),
  ),
  /** Originais a repor: entram na fila no mesmo passo em que o token avança. */
  restore_ids: z.array(z.string().min(1).max(200)),
});

/** Guarda o token de página e põe na fila os ficheiros novos (um evento novo volta a pô-lo pendente). */
function saveSync(db: Db, ctx: Ctx, input: z.input<typeof syncInput>): Promise<void> {
  return runWrite(
    db,
    ctx,
    {
      action: "drive_inbox_sync",
      entity: "drive_inbox",
      schema: syncInput,
      async run(tx, i) {
        await tx.query(
          `insert into sistema.drive_inbox_state (id, page_token) values ('changes', $1)
           on conflict (id) do update set page_token = excluded.page_token, updated_at = now()`,
          [i.next_token],
        );
        if (i.files.length > 0) {
          // Um evento sem conteúdo novo (permissões, nome, "fantasma") não devolve tentativas:
          // só um SHA-256/revisão diferente, ou um ficheiro já resolvido que voltou, o faz.
          await tx.query(
            `insert into sistema.drive_inbox_file (drive_file_id, fingerprint)
             select * from unnest($1::text[], $2::text[])
             on conflict (drive_file_id) do update
               set state = case
                     when sistema.drive_inbox_file.fingerprint is distinct from excluded.fingerprint
                       or sistema.drive_inbox_file.state not in ('pending')
                     then 'pending' else sistema.drive_inbox_file.state end,
                   attempts = case
                     when sistema.drive_inbox_file.fingerprint is distinct from excluded.fingerprint
                       or sistema.drive_inbox_file.state not in ('pending')
                     then 0 else sistema.drive_inbox_file.attempts end,
                   error_code = case
                     when sistema.drive_inbox_file.fingerprint is distinct from excluded.fingerprint
                       or sistema.drive_inbox_file.state not in ('pending')
                     then null else sistema.drive_inbox_file.error_code end,
                   fingerprint = excluded.fingerprint,
                   updated_at = now()`,
            [i.files.map((f) => f.id), i.files.map((f) => f.fingerprint)],
          );
        }
        if (i.restore_ids.length > 0) {
          await tx.query(
            `insert into sistema.drive_inbox_file (drive_file_id, state)
             select unnest($1::text[]), 'restore'
             on conflict (drive_file_id) do update
               set state = 'restore', attempts = 0, error_code = null, updated_at = now()`,
            [i.restore_ids],
          );
        }
        return {
          result: undefined,
          entityId: null,
          fields: [
            "page_token",
            ...(i.files.length > 0 ? ["drive_inbox_file"] : []),
            ...(i.restore_ids.length > 0 ? ["restore_queue"] : []),
          ],
        };
      },
    },
    input,
  );
}

const fileInput = z.strictObject({
  drive_file_id: z.string().min(1).max(200),
  state: z.enum(["pending", "done", "duplicate", "gone"]),
  /** Falha: tentativas a somar (`final` esgota-as de uma vez). */
  failure: z.strictObject({ code: z.string().max(100), final: z.boolean() }).optional(),
  /** Documento a que a ação diz respeito (duplicado ou ingerido), para o audit_log. */
  document_id: z.string().max(100).optional(),
});

function markFile(db: Db, ctx: Ctx, action: string, input: z.input<typeof fileInput>) {
  return runWrite(
    db,
    ctx,
    {
      action,
      entity: input.document_id ? "document" : "drive_inbox_file",
      schema: fileInput,
      async run(tx, i) {
        await tx.query(
          `update sistema.drive_inbox_file
              set state = $2,
                  attempts = case when $3::boolean then $5 when $4::boolean then attempts + 1 else attempts end,
                  error_code = $6,
                  updated_at = now()
            where drive_file_id = $1`,
          [
            i.drive_file_id,
            i.state,
            i.failure?.final === true,
            i.failure !== undefined,
            MAX_INBOX_ATTEMPTS,
            i.failure?.code ?? null,
          ],
        );
        return {
          result: undefined,
          entityId: i.document_id ?? i.drive_file_id,
          fields: i.failure ? ["state", "attempts", "error_code"] : ["state"],
        };
      },
    },
    input,
  );
}

const restoreInput = z.strictObject({
  document_id: z.string().max(100),
  drive_file_id: z.string().min(1).max(200),
});

const restoreFailureInput = z.strictObject({
  drive_file_id: z.string().min(1).max(200),
  code: z.string().max(100),
  state: z.enum(["restore", "gone"]),
});

/**
 * Uma reposição falhou: a fila guarda o código e as tentativas; repete-se na janela seguinte, até
 * MAX_RESTORE_ATTEMPTS falhas seguidas (depois fica `failed`).
 */
function markRestoreFailure(db: Db, ctx: Ctx, input: z.input<typeof restoreFailureInput>) {
  return runWrite(
    db,
    ctx,
    {
      action: "restore_trashed_original_failed",
      entity: "drive_inbox_file",
      schema: restoreFailureInput,
      async run(tx, i) {
        await tx.query(
          `update sistema.drive_inbox_file
              set state = case when $2 = 'restore' and attempts + 1 >= $4 then 'failed' else $2 end,
                  attempts = attempts + 1, error_code = $3, updated_at = now()
            where drive_file_id = $1`,
          [i.drive_file_id, i.state, i.code, MAX_RESTORE_ATTEMPTS],
        );
        return {
          result: undefined,
          entityId: i.drive_file_id,
          fields: ["state", "attempts", "error_code"],
        };
      },
    },
    input,
  );
}

/** Repõe um original no Drive (`trashed=false`) e audita: só ids e nomes de campos. */
function restoreOriginal(
  db: Db,
  ctx: Ctx,
  inbox: DriveInbox,
  input: z.input<typeof restoreInput>,
): Promise<void> {
  return runWrite(
    db,
    ctx,
    {
      action: "restore_trashed_original",
      entity: "document",
      schema: restoreInput,
      entityIdOf: (i) => i.document_id,
      async run(tx, i) {
        await inbox.restore(i.drive_file_id);
        await tx.query(
          `update sistema.drive_inbox_file set state = 'restored', error_code = null, updated_at = now()
            where drive_file_id = $1`,
          [i.drive_file_id],
        );
        return { result: undefined, entityId: i.document_id, fields: ["trashed"] };
      },
    },
    input,
  );
}

// --- leituras ---

async function documentBySha(db: Db, sha256: string): Promise<string | null> {
  const r = await db.query<{ id: string }>(
    "select coalesce(batch_primary_id, id) as id from arquivo.document where sha256 = $1",
    [sha256],
  );
  return r.rows[0]?.id ?? null;
}

async function knownOriginals(db: Db, driveFileIds: string[]): Promise<Map<string, string>> {
  if (driveFileIds.length === 0) return new Map();
  const r = await db.query<{ id: string; drive_file_id: string }>(
    "select id, drive_file_id from arquivo.document where drive_file_id = any($1::text[])",
    [driveFileIds],
  );
  return new Map(r.rows.map((x) => [x.drive_file_id, x.id]));
}

async function restoreQueue(
  db: Db,
  limit: number,
): Promise<{ driveFileId: string; documentId: string | null }[]> {
  const r = await db.query<{ drive_file_id: string; document_id: string | null }>(
    `select q.drive_file_id, d.id as document_id
       from sistema.drive_inbox_file q
       left join arquivo.document d on d.drive_file_id = q.drive_file_id
      where q.state = 'restore'
      order by q.created_at, q.drive_file_id limit $1`,
    [limit],
  );
  return r.rows.map((x) => ({ driveFileId: x.drive_file_id, documentId: x.document_id }));
}

async function readToken(db: Db): Promise<string | null> {
  const r = await db.query<{ page_token: string }>(
    "select page_token from sistema.drive_inbox_state where id = 'changes'",
  );
  return r.rows[0]?.page_token ?? null;
}

async function queue(db: Db, limit: number): Promise<string[]> {
  const r = await db.query<{ drive_file_id: string }>(
    `select drive_file_id from sistema.drive_inbox_file
      where state = 'pending' and attempts < $1
      order by created_at, drive_file_id limit $2`,
    [MAX_INBOX_ATTEMPTS, limit],
  );
  return r.rows.map((x) => x.drive_file_id);
}

async function pendingCount(db: Db): Promise<number> {
  const r = await db.query<{ n: number }>(
    "select count(*)::int as n from sistema.drive_inbox_file where state = 'pending' and attempts < $1",
    [MAX_INBOX_ATTEMPTS],
  );
  return r.rows[0]?.n ?? 0;
}

// --- tratamento de um ficheiro ---

type Outcome = "ingested" | "duplicate" | "gone" | "failed";

async function processFile(
  deps: DriveInboxDeps,
  ctx: Ctx,
  folderId: string,
  id: string,
): Promise<Outcome> {
  const { db, inbox, store } = deps;
  const file: InboxFile | null = await inbox.getFile(id);
  if (!file || file.trashed || isFolder(file) || !file.parents.includes(folderId)) {
    await markFile(db, ctx, "drive_inbox_file_gone", { drive_file_id: id, state: "gone" });
    return "gone";
  }
  const duplicado = async (documentId: string): Promise<Outcome> => {
    await inbox.trash(id);
    await markFile(db, ctx, "drive_inbox_duplicate", {
      drive_file_id: id,
      state: "duplicate",
      document_id: documentId,
    });
    return "duplicate";
  };
  try {
    if (isGoogleNative(file)) {
      throw new DomainError("VALIDATION", "Os ficheiros nativos do Google não se guardam.");
    }
    if (file.sizeBytes !== undefined && file.sizeBytes > MAX_ORIGINAL_BYTES) {
      throw new DomainError("VALIDATION", "O ficheiro excede o tamanho máximo.");
    }
    // O Drive já deu o SHA-256: um duplicado conhecido não precisa de ser descarregado.
    const conhecido = file.sha256 ? await documentBySha(db, file.sha256) : null;
    if (conhecido) return await duplicado(conhecido);
    const bytes = await inbox.download(id);
    const r = await ingestOriginal(db, store, ctx, {
      bytes,
      ...(file.name ? { filename: file.name } : {}),
      mimeType: file.mimeType ?? "application/octet-stream",
      origin: "drive",
    });
    if (r.duplicate) return await duplicado(r.document_id);
    await inbox.trash(id);
    await markFile(db, ctx, "drive_inbox_ingested", {
      drive_file_id: id,
      state: "done",
      document_id: r.document_id,
    });
    return "ingested";
  } catch (erro) {
    const permanente = erro instanceof DomainError && erro.code === "VALIDATION";
    await markFile(db, ctx, "drive_inbox_file_failed", {
      drive_file_id: id,
      state: "pending",
      failure: { code: errorCode(erro), final: permanente },
    });
    log.warn("drive_inbox.file_failed", { error_code: errorCode(erro) });
    return "failed";
  }
}

// --- execução ---

/** Uma execução do job `drive_inbox`. Sem estado fora da base de dados. */
export async function runDriveInbox(deps: DriveInboxDeps): Promise<DriveInboxResult> {
  const { db, inbox } = deps;
  const ctx: Ctx = deps.ctx ?? { channel: "job" };
  // O lock vive numa transação parada durante o trabalho (como o `index_archive`).
  return db.transaction(async (lockTx) => {
    const l = await lockTx.query<{ ok: boolean }>("select pg_try_advisory_xact_lock($1) as ok", [
      INBOX_LOCK_KEY,
    ]);
    if (!l.rows[0]?.ok) return { ...VAZIO };
    const out: DriveInboxResult = { ...VAZIO, status: "done" };
    const folderId = await inbox.ensureFolder();

    // 1. O que mudou (ou, sem token válido, o que está na pasta).
    const token = await readToken(db);
    let changes: Awaited<ReturnType<DriveInbox["listChanges"]>> | null = null;
    if (token !== null) {
      try {
        changes = await inbox.listChanges(token);
      } catch (erro) {
        if (!(erro instanceof StoreError && erro.code === "store_not_found")) throw erro;
        out.restarted = true;
      }
    }
    const candidatos = new Map<string, string | null>();
    const noLixo = new Set<string>();
    let nextToken: string;
    if (changes) {
      nextToken = changes.nextToken;
      for (const c of changes.changes) {
        const f = c.file;
        if (c.removed || !f || isFolder(f)) continue;
        if (f.trashed) {
          candidatos.delete(c.fileId);
          noLixo.add(c.fileId);
        } else if (f.parents.includes(folderId)) {
          noLixo.delete(c.fileId);
          candidatos.set(c.fileId, fingerprintOf(f));
        } else {
          noLixo.delete(c.fileId);
        }
      }
    } else {
      out.restarted = true;
      // O token primeiro: o que chegar durante a listagem aparece na vez seguinte (duplicado = sem efeito).
      nextToken = await inbox.startPageToken();
      for (const f of await inbox.listFolder(folderId)) candidatos.set(f.id, fingerprintOf(f));
    }

    // 2. Fila e token na mesma transação: nada se perde se a execução parar a meio. Os originais no
    //    lixo entram numa fila persistente, por isso uma reposição que falha não bloqueia a Entrada.
    const conhecidos = await knownOriginals(db, [...noLixo]);
    await saveSync(db, ctx, {
      next_token: nextToken,
      files: [...candidatos].map(([id, fingerprint]) => ({ id, fingerprint })),
      restore_ids: [...conhecidos.keys()],
    });

    // 3. Reposições pendentes (desta janela e de anteriores). Falhas ficam na fila e contam-se.
    for (const { driveFileId, documentId } of await restoreQueue(db, MAX_RESTORES_PER_RUN)) {
      if (deps.shouldStop?.()) break;
      if (documentId === null) {
        await markRestoreFailure(db, ctx, {
          drive_file_id: driveFileId,
          code: "document_unknown",
          state: "gone",
        });
        continue;
      }
      try {
        await restoreOriginal(db, ctx, inbox, {
          document_id: documentId,
          drive_file_id: driveFileId,
        });
        out.restored++;
      } catch (erro) {
        if (erro instanceof StoreError && erro.code === "store_not_found") {
          out.missing++;
          await markRestoreFailure(db, ctx, {
            drive_file_id: driveFileId,
            code: "store_not_found",
            state: "gone",
          });
        } else {
          out.restoreFailed++;
          await markRestoreFailure(db, ctx, {
            drive_file_id: driveFileId,
            code: errorCode(erro),
            state: "restore",
          });
          log.warn("drive_inbox.restore_failed", { error_code: errorCode(erro) });
        }
      }
    }

    // 4. Ingestão.
    for (const id of await queue(db, MAX_FILES_PER_RUN)) {
      if (deps.shouldStop?.()) break;
      const r = await processFile(deps, ctx, folderId, id);
      if (r === "ingested") out.ingested++;
      else if (r === "duplicate") out.duplicates++;
      else if (r === "failed") out.failed++;
    }
    out.pending = await pendingCount(db);
    return out;
  });
}
