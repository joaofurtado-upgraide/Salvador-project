import { z } from "zod";
import type { Db, Queryable } from "../db/db.js";
import { runWrite } from "./audit.js";
import { DomainError } from "./errors.js";
import { refStatus } from "./markers/ref-status.js";
import { agora, type Ctx } from "./types.js";

const numero = z.number().finite();

export const labMarkerSchema = z.object({
  marker: z.string().trim().min(1),
  value: numero.nullish(),
  value_text: z.string().nullish(),
  unit: z.string(),
  value_converted: numero.nullish(),
  unit_converted: z.string().nullish(),
  ref_low: numero.nullish(),
  ref_high: numero.nullish(),
  ref_text: z.string().nullish(),
  collected_on: z.iso.date().nullish(),
  // Campos da leitura por LLM (D4); o seed não os traz.
  comparator: z.enum(["<", ">"]).nullish(),
  flags: z.array(z.string()).optional(),
  printed_name: z.string().nullish(),
  ref_low_converted: numero.nullish(),
  ref_high_converted: numero.nullish(),
  out_of_range: z.enum(["low", "high"]).nullish(),
  /** Sinal impresso pelo laboratório, já normalizado (H ou L). */
  lab_flag: z.enum(["H", "L"]).nullish(),
});

export const labExtractionSchema = z.object({
  doc_date: z.iso.date(),
  lab: z.string().nullish(),
  doc_type: z.string().trim().min(1),
  markers: z.array(labMarkerSchema),
});
export type LabExtraction = z.infer<typeof labExtractionSchema>;

export const registerExtractionInput = z.strictObject({
  document_id: z.uuid(),
  model: z.string().trim().min(1),
  prompt_version: z.string().trim().min(1),
  raw: z.unknown(),
});

export const confirmDocumentInput = z.strictObject({
  document_id: z.uuid(),
  extraction_id: z
    .uuid()
    .optional()
    .describe("Id da extração que o utilizador viu (extraction_id do get_document)."),
  accept_flagged: z
    .array(z.number().int().min(0))
    .max(1000)
    .optional()
    .describe("Índices (0, 1, ...) dos marcadores assinalados que o utilizador aceitou."),
});

/** Versão da ferramenta: exige a extração que o utilizador viu. */
export const confirmDocumentToolInput = confirmDocumentInput.required({ extraction_id: true });

export const rejectDocumentInput = z.strictObject({
  document_id: z.uuid(),
  reason: z.string().trim().min(1).max(500).optional(),
});

async function documentoExiste(tx: Queryable, id: string): Promise<boolean> {
  const r = await tx.query("select 1 from arquivo.document where id = $1", [id]);
  return Boolean(r.rowCount);
}

function lerExtracao(raw: unknown): LabExtraction {
  const p = labExtractionSchema.safeParse(raw);
  if (!p.success) {
    throw new DomainError("VALIDATION", "A extração do documento não tem o formato esperado.");
  }
  return p.data;
}

/** Grava a extração e põe o documento em 'pending'. Não escreve em lab_marker. */
export function registerExtraction(db: Db, ctx: Ctx, input: unknown): Promise<{ id: string }> {
  return runWrite(
    db,
    ctx,
    {
      action: "register_extraction",
      entity: "document",
      schema: registerExtractionInput,
      entityIdOf: (i) => i.document_id,
      async run(tx, i) {
        if (!(await documentoExiste(tx, i.document_id))) {
          throw new DomainError("NOT_FOUND", "Documento não encontrado.");
        }
        const ext = lerExtracao(i.raw);
        const st = await tx.query<{ status: string }>(
          "select status from factos.document_status where document_id = $1 for update",
          [i.document_id],
        );
        if (st.rows[0]?.status === "confirmed") {
          throw new DomainError("INVALID_STATE", "O documento já foi confirmado.");
        }
        const e = await tx.query<{ id: string }>(
          `insert into arquivo.document_extraction (document_id, model, prompt_version, raw)
           values ($1, $2, $3, $4::jsonb) returning id`,
          [i.document_id, i.model, i.prompt_version, JSON.stringify(i.raw)],
        );
        await tx.query(
          `insert into factos.document_status (document_id, status, doc_type, doc_date, lab)
           values ($1, 'pending', $2, $3, $4)
           on conflict (document_id) do update
             set status = 'pending', doc_type = excluded.doc_type, doc_date = excluded.doc_date,
                 lab = excluded.lab, updated_at = now()`,
          [i.document_id, ext.doc_type, ext.doc_date, ext.lab ?? null],
        );
        return {
          result: { id: (e.rows[0] as { id: string }).id },
          entityId: i.document_id,
          fields: ["document_id", "model", "prompt_version", "raw", "status"],
        };
      },
    },
    input,
  );
}

const TIPOS_PT: Record<string, string> = {
  analises: "Análises",
  lab: "Análises",
  relatorio_medico: "Relatório médico",
  receita: "Receita",
  exame_imagem: "Exame de imagem",
};

function dataPt(iso: string): string {
  const [a, m, d] = iso.split("-");
  return `${d}/${m}/${a}`;
}

/** Conta de "fora da referência" de um marcador extraído: a regra única (markers/ref-status). */
function estaFora(m: LabExtraction["markers"][number]): boolean {
  const e = refStatus(
    m.value ?? null,
    m.ref_low ?? null,
    m.ref_high ?? null,
    m.comparator ?? null,
    m.lab_flag ?? null,
  );
  return e === "low" || e === "high";
}

export interface ConfirmDocumentResult {
  document_id: string;
  /** false se o documento já estava confirmado (nada foi gravado). */
  changed: boolean;
  markers_confirmed: number;
  /** Marcadores assinalados que ficaram de fora. */
  flagged_left_out: number;
  out_of_range: number;
  confirmation_pt: string;
}

export function confirmationText(
  docType: string | null,
  docDate: string,
  lab: string | null,
  confirmed: number,
  outOfRange: number,
  leftOut: number,
): string {
  const tipo = TIPOS_PT[docType ?? ""] ?? "Documento";
  const cabeca = `${tipo} de ${dataPt(docDate)}${lab ? `, ${lab}` : ""}`;
  if (confirmed === 0 && leftOut === 0) return `${cabeca}: confirmado, sem marcadores.`;
  const marcadores = `${confirmed} ${confirmed === 1 ? "marcador" : "marcadores"}`;
  const fora = outOfRange === 1 ? "1 fora da referência" : `${outOfRange} fora da referência`;
  const resto =
    leftOut === 0
      ? ""
      : leftOut === 1
        ? " 1 por rever fica de fora."
        : ` ${leftOut} por rever ficam de fora.`;
  return `${cabeca}: ${marcadores}, ${fora}.${resto}`;
}

/**
 * Confirma o documento inteiro: só então os marcadores passam para factos.lab_marker. Os sem
 * flags entram todos; os assinalados só se o índice vier em `accept_flagged`. Com `idempotent`,
 * um documento já confirmado devolve `changed: false` em vez de erro.
 */
export function confirmDocument(
  db: Db,
  ctx: Ctx,
  documentId: string,
  opts: { acceptFlagged?: number[]; idempotent?: boolean } = {},
): Promise<ConfirmDocumentResult> {
  return confirmDocumentInputCase(
    db,
    ctx,
    {
      document_id: documentId,
      ...(opts.acceptFlagged ? { accept_flagged: opts.acceptFlagged } : {}),
    },
    opts.idempotent ?? false,
  );
}

/** Caso de uso com a entrada tal como chega da ferramenta (validada aqui, em português). */
export function confirmDocumentInputCase(
  db: Db,
  ctx: Ctx,
  input: unknown,
  idempotent: boolean,
  requireExtraction = false,
): Promise<ConfirmDocumentResult> {
  return runWrite(
    db,
    ctx,
    {
      action: "confirm_document",
      entity: "document",
      schema: requireExtraction ? confirmDocumentToolInput : confirmDocumentInput,
      entityIdOf: (i) => i.document_id,
      async run(tx, i) {
        const st = await tx.query<{
          status: string;
          doc_date: string | null;
          lab: string | null;
          doc_type: string | null;
        }>(
          `select status, to_char(doc_date, 'YYYY-MM-DD') as doc_date, lab, doc_type
             from factos.document_status where document_id = $1 for update`,
          [i.document_id],
        );
        const estado = st.rows[0];
        if (!estado) {
          const existe = await documentoExiste(tx, i.document_id);
          throw new DomainError(
            existe ? "INVALID_STATE" : "NOT_FOUND",
            existe
              ? "O documento ainda não tem uma extração para confirmar."
              : "Documento não encontrado.",
          );
        }
        const ex = await tx.query<{ id: string; raw: unknown }>(
          `select id, raw from arquivo.document_extraction
            where document_id = $1 order by created_at desc, id desc limit 1`,
          [i.document_id],
        );
        if (estado.status === "confirmed" && idempotent) {
          const feitos = await tx.query<{ n: number; fora: number }>(
            `select count(*)::int as n,
                    (count(*) filter (where factos.ref_status(value, ref_low, ref_high,
                                                              comparator, lab_flag) in ('low', 'high')))::int as fora
               from factos.lab_marker where document_id = $1 and superseded_by is null`,
            [i.document_id],
          );
          const { n, fora } = feitos.rows[0] as { n: number; fora: number };
          return {
            result: {
              document_id: i.document_id,
              changed: false as boolean,
              markers_confirmed: n,
              flagged_left_out: 0,
              out_of_range: fora,
              confirmation_pt:
                "Este documento já estava confirmado. " +
                confirmationText(
                  estado.doc_type,
                  estado.doc_date ?? "0000-00-00",
                  estado.lab,
                  n,
                  fora,
                  0,
                ),
            },
            entityId: i.document_id,
            fields: [],
          };
        }
        if (estado.status !== "pending") {
          throw new DomainError("INVALID_STATE", "O documento não está pendente de confirmação.");
        }
        if (!ex.rows[0]) {
          throw new DomainError("INVALID_STATE", "O documento não tem extração para confirmar.");
        }
        if (i.extraction_id !== undefined && i.extraction_id !== ex.rows[0].id) {
          throw new DomainError(
            "INVALID_STATE",
            "O documento foi lido de novo desde que o viste. Pede-me para o mostrar outra vez e confirma a versão mais recente.",
          );
        }
        const ext = lerExtracao(ex.rows[0].raw);
        const aceites = new Set(i.accept_flagged ?? []);
        for (const n of aceites) {
          if (n >= ext.markers.length) {
            throw new DomainError("VALIDATION", `O marcador ${n} não existe neste documento.`);
          }
        }
        const confirmedAt = agora(ctx);
        let confirmados = 0;
        let fora = 0;
        let deFora = 0;
        for (const [n, m] of ext.markers.entries()) {
          const assinalado = (m.flags ?? []).length > 0;
          if (assinalado && !aceites.has(n)) {
            deFora++;
            continue;
          }
          await tx.query(
            `insert into factos.lab_marker
               (document_id, marker, value, value_text, unit_original, value_converted,
                unit_converted, ref_low, ref_high, ref_text, collected_on, confirmed_at,
                comparator, flags, printed_name, ref_low_converted, ref_high_converted, lab_flag)
             values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18)`,
            [
              i.document_id,
              m.marker,
              m.value ?? null,
              m.value_text ?? null,
              m.unit,
              m.value_converted ?? null,
              m.unit_converted ?? null,
              m.ref_low ?? null,
              m.ref_high ?? null,
              m.ref_text ?? null,
              m.collected_on ?? ext.doc_date,
              confirmedAt,
              m.comparator ?? null,
              m.flags ?? [],
              m.printed_name ?? null,
              m.ref_low_converted ?? null,
              m.ref_high_converted ?? null,
              m.lab_flag ?? null,
            ],
          );
          confirmados++;
          if (estaFora(m)) fora++;
        }
        await tx.query(
          `update factos.document_status
              set status = 'confirmed', confirmed_at = $2, updated_at = now()
            where document_id = $1`,
          [i.document_id, confirmedAt],
        );
        return {
          result: {
            document_id: i.document_id,
            changed: true,
            markers_confirmed: confirmados,
            flagged_left_out: deFora,
            out_of_range: fora,
            confirmation_pt: confirmationText(
              estado.doc_type,
              ext.doc_date,
              ext.lab ?? null,
              confirmados,
              fora,
              deFora,
            ),
          },
          entityId: i.document_id,
          fields: ["status", "confirmed_at", "lab_marker"],
        };
      },
    },
    input,
  );
}

/** Rejeita o documento: nada entra nos factos. Já rejeitado devolve `changed: false`. */
export function rejectDocument(
  db: Db,
  ctx: Ctx,
  input: unknown,
): Promise<{ document_id: string; changed: boolean; confirmation_pt: string }> {
  return runWrite(
    db,
    ctx,
    {
      action: "reject_document",
      entity: "document",
      schema: rejectDocumentInput,
      entityIdOf: (i) => i.document_id,
      async run(tx, i) {
        const st = await tx.query<{ status: string }>(
          "select status from factos.document_status where document_id = $1 for update",
          [i.document_id],
        );
        const estado = st.rows[0]?.status;
        if (!estado) {
          throw new DomainError(
            (await documentoExiste(tx, i.document_id)) ? "INVALID_STATE" : "NOT_FOUND",
            "Documento não encontrado.",
          );
        }
        if (estado === "confirmed") {
          throw new DomainError("INVALID_STATE", "O documento já foi confirmado e não se rejeita.");
        }
        if (estado === "rejected") {
          return {
            result: {
              document_id: i.document_id,
              changed: false as boolean,
              confirmation_pt: "Este documento já estava rejeitado.",
            },
            entityId: i.document_id,
            fields: [],
          };
        }
        await tx.query(
          `update factos.document_status
              set status = 'rejected', reject_reason = $2, updated_at = now()
            where document_id = $1`,
          [i.document_id, i.reason ?? null],
        );
        return {
          result: {
            document_id: i.document_id,
            changed: true,
            confirmation_pt: "Documento rejeitado. Nada entrou nos teus dados.",
          },
          entityId: i.document_id,
          fields: i.reason ? ["status", "reject_reason"] : ["status"],
        };
      },
    },
    input,
  );
}

export const listLabMarkersInput = z.strictObject({
  marker: z.string().trim().min(1).optional(),
  from: z.iso.date().optional(),
  to: z.iso.date().optional(),
});

export interface LabMarkerRow {
  id: string;
  marker: string;
  value: number | null;
  value_text: string | null;
  unit_original: string | null;
  value_converted: number | null;
  unit_converted: string | null;
  ref_low: number | null;
  ref_high: number | null;
  ref_text: string | null;
  collected_on: string;
  confirmed_at: Date;
  document_id: string;
  filename: string | null;
  doc_date: string | null;
  lab: string | null;
  origin: string;
  comparator: "<" | ">" | null;
  /** factos.ref_status (regra única, no SQL): low, normal, high ou unknown. */
  ref_status: "low" | "normal" | "high" | "unknown";
  /** low/high de ref_status, senão null. */
  out_of_range: "low" | "high" | null;
}

/** Leitura: só marcadores confirmados e não substituídos, com documento e data. */
export async function listLabMarkers(db: Db | Queryable, input: unknown): Promise<LabMarkerRow[]> {
  const p = listLabMarkersInput.safeParse(input ?? {});
  if (!p.success) {
    throw new DomainError("VALIDATION", "Filtros inválidos para os marcadores.");
  }
  const { marker, from, to } = p.data;
  const r = await db.query<LabMarkerRow>(
    `select m.id, m.marker, m.value, m.value_text, m.unit_original, m.value_converted,
            m.unit_converted, m.ref_low, m.ref_high, m.ref_text,
            to_char(m.collected_on, 'YYYY-MM-DD') as collected_on, m.confirmed_at,
            m.document_id, d.filename, to_char(s.doc_date, 'YYYY-MM-DD') as doc_date,
            s.lab, m.origin, m.comparator, st.ref_status,
            case when st.ref_status in ('low', 'high') then st.ref_status end as out_of_range
       from factos.lab_marker m
       join factos.document_status s on s.document_id = m.document_id and s.status = 'confirmed'
       join arquivo.document d on d.id = m.document_id
      cross join lateral (
        select factos.ref_status(m.value, m.ref_low, m.ref_high, m.comparator, m.lab_flag) as ref_status
      ) st
      where m.superseded_by is null
        and ($1::text is null or m.marker = $1)
        and ($2::date is null or m.collected_on >= $2)
        and ($3::date is null or m.collected_on <= $3)
      order by m.collected_on, m.marker, m.confirmed_at, m.id`,
    [marker ?? null, from ?? null, to ?? null],
  );
  return r.rows;
}

// ---------- leitura por LLM (D4) ----------

export const DERIVED_TEXT_NOTICE =
  "[Transcrição automática (derivada) feita pelo Health Hub. Não é o documento original.]";

export const recordReadingInput = z.strictObject({
  document_id: z.uuid(),
  lease_token: z.uuid(),
  model: z.string().trim().min(1),
  prompt_version: z.string().trim().min(1),
  usage: z.object({ input_tokens: z.number(), output_tokens: z.number() }),
  /** Saída bruta do LLM, tal como veio. */
  llm_output: z.unknown(),
  /** Extração já verificada (formato de labExtractionSchema, com flags por marcador). */
  verified: labExtractionSchema.extend({
    language: z.string().nullish(),
    summary_pt: z.string().nullish(),
    doctor: z.string().nullish(),
    specialty: z.string().nullish(),
    tags: z.array(z.string()).optional(),
    transcription: z.string().nullish(),
  }),
  title: z.string().min(1),
  specialty: z.string().nullish(),
  page_count: z.number().int().min(1),
  doc_date_missing: z.boolean(),
  probable_duplicate_of: z.uuid().nullish(),
});

/**
 * Grava o resultado de uma leitura: extração bruta e verificada em `arquivo.document_extraction`,
 * texto derivado em `arquivo.archive_text` e o documento passa a 'pending' com as flags.
 * Não escreve em lab_marker (só `confirm_document` o faz).
 */
export function recordReading(
  db: Db,
  ctx: Ctx,
  input: z.input<typeof recordReadingInput>,
): Promise<{ extraction_id: string | null; flagged: number; discarded: boolean }> {
  return runWrite(
    db,
    ctx,
    {
      action: "record_reading",
      entity: "document",
      schema: recordReadingInput,
      entityIdOf: (i) => i.document_id,
      async run(tx, i) {
        const st = await tx.query<{ status: string }>(
          "select status from factos.document_status where document_id = $1 for update",
          [i.document_id],
        );
        const estado = st.rows[0]?.status;
        if (!estado) throw new DomainError("NOT_FOUND", "Documento não encontrado.");
        // Só grava quem ainda tem o lease e se o documento continua por ler. Senão descarta:
        // uma tentativa lenta não pisa a confirmação, a rejeição nem uma leitura mais recente.
        const lease = await tx.query(
          `select 1 from sistema.document_read
            where document_id = $1 and lease_token = $2 and finished_at is null for update`,
          [i.document_id, i.lease_token],
        );
        if (!lease.rowCount || (estado !== "unread" && estado !== "read_error")) {
          return {
            result: {
              extraction_id: null as string | null,
              flagged: 0,
              discarded: true as boolean,
            },
            entityId: i.document_id,
            fields: [],
          };
        }
        // Uma página do lote chegou enquanto o LLM lia: o resultado está incompleto. Fecha o lease,
        // devolve a tentativa (nunca abaixo de 1, a tabela exige attempts > 0) e o documento fica
        // como estava, para ser relido com todas as páginas.
        const pags = await tx.query<{ n: number }>(
          "select count(*)::int as n from arquivo.document where id = $1 or batch_primary_id = $1",
          [i.document_id],
        );
        if ((pags.rows[0]?.n ?? 0) > i.page_count) {
          await tx.query(
            `update sistema.document_read
                set finished_at = $2, attempts = greatest(attempts - 1, 1)
              where document_id = $1`,
            [i.document_id, agora(ctx)],
          );
          return {
            result: {
              extraction_id: null as string | null,
              flagged: 0,
              discarded: true as boolean,
            },
            entityId: i.document_id,
            fields: [],
          };
        }
        const v = i.verified;
        const raw = {
          doc_type: v.doc_type,
          doc_date: v.doc_date,
          lab: v.lab ?? null,
          language: v.language ?? null,
          doctor: v.doctor ?? null,
          specialty: v.specialty ?? null,
          summary_pt: v.summary_pt ?? null,
          markers: v.markers,
          usage: i.usage,
          llm: i.llm_output,
        };
        lerExtracao(raw);
        const e = await tx.query<{ id: string }>(
          `insert into arquivo.document_extraction (document_id, model, prompt_version, raw)
           values ($1, $2, $3, $4::jsonb) returning id`,
          [i.document_id, i.model, i.prompt_version, JSON.stringify(raw)],
        );
        const body = `${DERIVED_TEXT_NOTICE}\n\n${v.transcription ?? ""}`.trimEnd();
        await tx.query(
          `insert into arquivo.archive_text (document_id, language, title, summary_pt, tags, body)
           values ($1, $2, $3, $4, $5, $6)`,
          [i.document_id, v.language ?? "pt", i.title, v.summary_pt ?? null, v.tags ?? [], body],
        );
        const assinalados = v.markers
          .map((m, index) => ({ index, flags: m.flags ?? [] }))
          .filter((m) => m.flags.length > 0);
        const fora = v.markers.filter((m) => estaFora(m)).length;
        const flags = {
          marker_count: v.markers.length,
          out_of_range_count: fora,
          flagged_count: assinalados.length,
          flagged: assinalados,
          ...(i.doc_date_missing ? { doc_date_missing: true } : {}),
          ...(i.probable_duplicate_of ? { probable_duplicate_of: i.probable_duplicate_of } : {}),
        };
        await tx.query(
          `update factos.document_status
              set status = 'pending', doc_type = $2, doc_date = $3, lab = $4, specialty = $5,
                  flags = $6::jsonb, page_count = $7, read_error_code = null, updated_at = now()
            where document_id = $1`,
          [
            i.document_id,
            v.doc_type,
            v.doc_date,
            v.lab ?? null,
            i.specialty ?? null,
            JSON.stringify(flags),
            i.page_count,
          ],
        );
        await tx.query(
          `update sistema.document_read set finished_at = $2, last_error_code = null
            where document_id = $1`,
          [i.document_id, agora(ctx)],
        );
        return {
          result: {
            extraction_id: (e.rows[0] as { id: string }).id,
            flagged: assinalados.length,
            discarded: false,
          },
          entityId: i.document_id,
          fields: ["document_extraction", "archive_text", "status", "flags"],
        };
      },
    },
    input,
  );
}

export const recordReadErrorInput = z.strictObject({
  document_id: z.uuid(),
  lease_token: z.uuid(),
  code: z.string().regex(/^[A-Za-z0-9_.-]{1,64}$/),
});

/** A leitura falhou: 'read_error' com um código estável; o job seguinte tenta de novo (até 3). */
export function recordReadError(db: Db, ctx: Ctx, input: unknown): Promise<void> {
  return runWrite(
    db,
    ctx,
    {
      action: "record_read_error",
      entity: "document",
      schema: recordReadErrorInput,
      entityIdOf: (i) => i.document_id,
      async run(tx, i) {
        // Bloqueia o estado primeiro, pela mesma ordem do recordReading, do claimReads e da
        // ingestão de páginas (estado, depois document_read): assim não há deadlock entre eles.
        await tx.query("select 1 from factos.document_status where document_id = $1 for update", [
          i.document_id,
        ]);
        // Só quem ainda tem o lease fecha a tentativa (senão já foi reclamada por outro).
        const lease = await tx.query(
          `update sistema.document_read set finished_at = $3, last_error_code = $4
            where document_id = $1 and lease_token = $2 and finished_at is null`,
          [i.document_id, i.lease_token, agora(ctx), i.code],
        );
        if (!lease.rowCount) return { result: undefined, entityId: i.document_id, fields: [] };
        const r = await tx.query(
          `update factos.document_status
              set status = 'read_error', read_error_code = $2, updated_at = now()
            where document_id = $1 and status in ('unread', 'read_error')`,
          [i.document_id, i.code],
        );
        return {
          result: undefined,
          entityId: i.document_id,
          fields: r.rowCount ? ["status", "read_error_code"] : [],
        };
      },
    },
    input,
  );
}
