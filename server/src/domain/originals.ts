// Entrada de originais (PDF de análises, fotografias): o ficheiro chega pelo servidor, fica no
// OriginalStore e é registado no arquivo. A leitura (extração) é outro passo, mais tarde.
import { createHash, randomUUID } from "node:crypto";
import { z } from "zod";
import type { Db, Queryable } from "../db/db.js";
import { errorCode, log } from "../log.js";
import { MAX_ORIGINAL_BYTES, type OriginalStore, type PutResult } from "../store/original-store.js";
import { runWrite } from "./audit.js";
import { DomainError } from "./errors.js";
import { sniffMime, type AcceptedMime } from "./mime.js";
import { isPasswordProtectedPdf } from "./pdf.js";
import { LEASE_MINUTES } from "./reading/claim.js";
import { lisbonDay } from "./time.js";
import { agora, type Ctx } from "./types.js";

/** Limite do upload pelo MCP (o conteúdo viaja em base64 dentro do JSON-RPC). */
export const MAX_MCP_UPLOAD_BYTES = 16 * 1024 * 1024;
/** Tamanho máximo, em caracteres, do base64 de 16 MiB. */
const MAX_BASE64_CHARS = Math.ceil(MAX_MCP_UPLOAD_BYTES / 3) * 4;

/** O tipo dos bytes não é um dos aceites. Continua a ser VALIDATION (a /v1 responde 415). */
export class UnsupportedMediaError extends DomainError {
  constructor() {
    super(
      "VALIDATION",
      "Tipo de ficheiro não suportado. Aceito PDF e fotografias (JPEG, PNG, WebP, HEIC).",
    );
    this.name = "UnsupportedMediaError";
  }
}

/** O ficheiro excede o limite do canal. Continua a ser VALIDATION (a /v1 responde 413). */
export class PayloadTooLargeError extends DomainError {
  constructor(limiteMb: number) {
    super("VALIDATION", `O ficheiro excede o tamanho máximo (${limiteMb} MiB).`);
    this.name = "PayloadTooLargeError";
  }
}

/** Gancho chamado depois de gravar um original novo, com o id do documento lógico. */
export type OnDocumentStored = (documentId: string) => void | Promise<void>;

export interface OriginalsHooks {
  /** A Tarefa 4 (leitura) liga-se aqui. Um erro do gancho nunca estraga o upload. */
  onDocumentStored?: OnDocumentStored | undefined;
}

export type DocumentStatus = "unread" | "pending" | "confirmed" | "rejected" | "read_error";

export interface IngestedOriginal {
  /** Documento lógico: o principal, no caso de um lote. */
  document_id: string;
  /** A linha de arquivo.document deste ficheiro. */
  page_id: string;
  duplicate: boolean;
  status: DocumentStatus;
}

export const ingestOriginalInput = z.strictObject({
  bytes: z.instanceof(Uint8Array),
  // Um nome só com espaços conta como "sem nome" (guarda-se null), não rejeita o ficheiro.
  filename: z.string().trim().max(255).optional(),
  /** Tipo indicado pelo cliente; vale o dos bytes (ver sniffMime). */
  mimeType: z.string().max(255),
  origin: z.enum(["atalho", "artefacto", "drive", "conversa"]),
  batchId: z.uuid().optional(),
  maxBytes: z.number().int().positive().max(MAX_ORIGINAL_BYTES).optional(),
});
export type IngestOriginalInput = z.input<typeof ingestOriginalInput>;

interface Existente {
  id: string;
  primary_id: string | null;
  status: DocumentStatus | null;
}

async function procurarPorHash(q: Queryable, sha256: string): Promise<IngestedOriginal | null> {
  const r = await q.query<Existente>(
    `select d.id, d.batch_primary_id as primary_id, s.status
       from arquivo.document d
       left join factos.document_status s on s.document_id = coalesce(d.batch_primary_id, d.id)
      where d.sha256 = $1`,
    [sha256],
  );
  const e = r.rows[0];
  if (!e) return null;
  return {
    document_id: e.primary_id ?? e.id,
    page_id: e.id,
    duplicate: true,
    status: e.status ?? "unread",
  };
}

function sha256Of(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

/**
 * Guarda o original e regista-o. O SHA-256 dos bytes tal como chegaram identifica-o: se já existe,
 * devolve o existente (`duplicate: true`) sem gravar nada. Fotografias com o mesmo `batchId` formam
 * um documento lógico: a primeira recebida é a principal (a única com linha em document_status).
 */
export async function ingestOriginal(
  db: Db,
  store: OriginalStore,
  ctx: Ctx,
  input: IngestOriginalInput,
  hooks: OriginalsHooks = {},
): Promise<IngestedOriginal> {
  const pre = ingestOriginalInput.shape.bytes.safeParse(input?.bytes);
  if (pre.success && pre.data.byteLength > 0) {
    const repetido = await procurarPorHash(db, sha256Of(pre.data));
    if (repetido) return repetido;
  }

  // Validação e envio para o store ANTES da transação: um upload de 16 a 25 MB ao Drive não pode
  // prender uma ligação da pool nem o lock do lote. O put é idempotente (a chave só depende do hash
  // e do ano). Se o INSERT falhar a seguir, fica um blob sem linha em arquivo.document; uma nova
  // tentativa reutiliza-o (o put devolve a mesma chave) e grava a linha.
  const id = randomUUID();
  let prep: { sha256: string; mime: AcceptedMime; put: PutResult } | undefined;
  try {
    const pi = ingestOriginalInput.safeParse(input);
    if (pi.success) {
      const i = pi.data;
      const limite = i.maxBytes ?? MAX_ORIGINAL_BYTES;
      if (i.bytes.byteLength === 0) throw new DomainError("VALIDATION", "O ficheiro está vazio.");
      if (i.bytes.byteLength > limite) throw new PayloadTooLargeError(limite / (1024 * 1024));
      const mime = sniffMime(i.bytes);
      if (!mime) throw new UnsupportedMediaError();
      const sha256 = sha256Of(i.bytes);
      const put = await store.put({
        sha256,
        bytes: i.bytes,
        mimeType: mime,
        year: Number(lisbonDay(agora(ctx)).slice(0, 4)),
        appProperties: { hh_document_id: id },
      });
      prep = { sha256, mime, put };
    }
  } catch (e) {
    if (e instanceof DomainError) {
      // Regista a rejeição na auditoria, como qualquer outro caso de uso.
      await runWrite(
        db,
        ctx,
        {
          action: "ingest_original",
          entity: "document",
          schema: z.unknown(),
          run: () => Promise.reject(e),
        },
        null,
      );
    }
    throw e;
  }

  const r = await runWrite(
    db,
    ctx,
    {
      action: "ingest_original",
      entity: "document",
      schema: ingestOriginalInput,
      async run(tx, i) {
        if (!prep) throw new Error("ingest_original_not_prepared");
        const { sha256, mime, put } = prep;
        // Um lote de cada vez: decide-se aqui qual é a página principal.
        if (i.batchId) {
          await tx.query("select pg_advisory_xact_lock(hashtextextended($1, 0))", [i.batchId]);
        }
        const now = agora(ctx);
        const filename = i.filename ? i.filename : undefined;
        let principal: string | null = null;
        if (i.batchId) {
          const p = await tx.query<{ id: string }>(
            `select id from arquivo.document
              where batch_id = $1 and batch_primary_id is null
              order by received_at, created_at limit 1`,
            [i.batchId],
          );
          principal = p.rows[0]?.id ?? null;
        }
        const ins = await tx.query<{ id: string }>(
          `insert into arquivo.document
             (id, sha256, storage_driver, storage_key, drive_file_id, drive_revision_id, filename,
              mime_type, size_bytes, origin, batch_id, batch_primary_id, received_at)
           values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)
           on conflict (sha256) do nothing
           returning id`,
          [
            id,
            sha256,
            store.driver,
            put.key,
            put.driveFileId ?? null,
            put.driveRevisionId ?? null,
            filename ?? null,
            mime,
            i.bytes.byteLength,
            i.origin,
            i.batchId ?? null,
            principal,
            now,
          ],
        );
        if (!ins.rows[0]) {
          // Outro pedido gravou os mesmos bytes entretanto.
          const repetido = await procurarPorHash(tx, sha256);
          if (!repetido) throw new Error("document_conflict_without_row");
          return { result: repetido, entityId: repetido.page_id, fields: [] };
        }

        const fields = [
          "sha256",
          "storage_driver",
          "storage_key",
          "mime_type",
          "size_bytes",
          "origin",
          ...(put.driveFileId !== undefined ? ["drive_file_id"] : []),
          ...(filename !== undefined ? ["filename"] : []),
          ...(i.batchId ? ["batch_id"] : []),
          ...(principal ? ["batch_primary_id"] : []),
        ];
        let status: DocumentStatus;
        if (principal) {
          // `for update`: serializa com o recordReading (que bloqueia a mesma linha e conta as
          // páginas), para uma das duas transações ver sempre a outra.
          const s = await tx.query<{ status: DocumentStatus }>(
            "select status from factos.document_status where document_id = $1 for update",
            [principal],
          );
          status = s.rows[0]?.status ?? "unread";
          if (status === "pending") {
            // O principal já foi lido sem esta página e ainda não foi confirmado: volta a 'unread'
            // para ser relido com todas as páginas. Se já estiver confirmado fica como está (os
            // factos só mudam com confirmação) e a página fica anexada sem leitura nova.
            await tx.query(
              `update factos.document_status
                  set status = 'unread', updated_at = now()
                where document_id = $1 and status = 'pending'`,
              [principal],
            );
            await tx.query(
              `update sistema.document_read set attempts = 1
                where document_id = $1 and finished_at is not null`,
              [principal],
            );
            status = "unread";
            fields.push("document_status");
          } else if (status === "read_error") {
            // A página nova dá direito a uma leitura, mesmo com as tentativas esgotadas (também com
            // o lease expirado de uma leitura abandonada). Com um lease ativo não muda nada: o
            // recordReading dessa leitura descarta o resultado por faltar esta página.
            await tx.query(
              `update sistema.document_read set attempts = 1
                where document_id = $1
                  and (finished_at is not null
                       or started_at < $2::timestamptz - ($3 || ' minutes')::interval)`,
              [principal, now, String(LEASE_MINUTES)],
            );
          }
        } else {
          const protegido = mime === "application/pdf" && isPasswordProtectedPdf(i.bytes);
          status = protegido ? "read_error" : "unread";
          await tx.query(
            `insert into factos.document_status (document_id, status, read_error_code)
             values ($1, $2, $3)`,
            [id, status, protegido ? "pdf_password" : null],
          );
          fields.push("document_status");
        }
        return {
          result: {
            document_id: principal ?? id,
            page_id: id,
            duplicate: false,
            status,
          } satisfies IngestedOriginal,
          entityId: id,
          fields,
        };
      },
    },
    input,
  );

  if (!r.duplicate && hooks.onDocumentStored) {
    try {
      const p = hooks.onDocumentStored(r.document_id);
      if (p)
        p.catch((e: unknown) => log.warn("document.hook_failed", { error_code: errorCode(e) }));
    } catch (e) {
      log.warn("document.hook_failed", { error_code: errorCode(e) });
    }
  }
  return r;
}

// --- upload pelo MCP (botão "+" do artefacto) ---

export const uploadDocumentInput = z.strictObject({
  filename: z
    .string()
    .trim()
    .min(1, "o nome do ficheiro não pode estar vazio")
    .max(255)
    .describe("Nome do ficheiro, como o utilizador o tem."),
  mime_type: z
    .string()
    .trim()
    .min(1)
    .max(255)
    .describe(
      "Tipo do ficheiro (application/pdf, image/jpeg, image/png, image/webp, image/heic, image/heif).",
    ),
  content_base64: z
    .string()
    .min(1, "o conteúdo não pode estar vazio")
    .max(MAX_BASE64_CHARS, "O ficheiro excede o tamanho máximo (16 MiB).")
    .describe("Conteúdo do ficheiro em base64 (até 16 MiB). Vem do ficheiro escolhido no ecrã."),
});

const BASE64 = /^[A-Za-z0-9+/]*={0,2}$/;

/** Descodifica base64 padrão, sem tolerar lixo (espaços, quebras, URL-safe, "=" a meio). */
export function decodeBase64Strict(texto: string): Uint8Array<ArrayBuffer> {
  if (texto.length % 4 !== 0 || !BASE64.test(texto)) {
    throw new DomainError("VALIDATION", "O conteúdo não é base64 válido.");
  }
  return new Uint8Array(Buffer.from(texto, "base64"));
}

/** Mesmo caso de uso do REST, para o MCP: origem `artefacto`, limite de 16 MiB. */
export async function uploadDocument(
  db: Db,
  store: OriginalStore,
  ctx: Ctx,
  input: unknown,
  hooks: OriginalsHooks = {},
): Promise<IngestedOriginal> {
  const p = uploadDocumentInput.safeParse(input);
  if (!p.success) {
    const partes = p.error.issues.map((i) => `${i.path.join(".") || "entrada"}: ${i.message}`);
    throw new DomainError("VALIDATION", `Dados inválidos. ${partes.join("; ")}`);
  }
  const bytes = decodeBase64Strict(p.data.content_base64);
  return ingestOriginal(
    db,
    store,
    ctx,
    {
      bytes,
      filename: p.data.filename,
      mimeType: p.data.mime_type,
      origin: "artefacto",
      maxBytes: MAX_MCP_UPLOAD_BYTES,
    },
    hooks,
  );
}
