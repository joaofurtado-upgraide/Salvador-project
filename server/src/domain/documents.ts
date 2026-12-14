import { z } from "zod";
import type { Db, Queryable } from "../db/db.js";
import { runWrite } from "./audit.js";
import { DomainError } from "./errors.js";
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

export const confirmDocumentInput = z.strictObject({ document_id: z.uuid() });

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

/** Confirma o documento: só então os marcadores passam para factos.lab_marker. */
export function confirmDocument(
  db: Db,
  ctx: Ctx,
  documentId: string,
): Promise<{ document_id: string; markers_confirmed: number }> {
  return runWrite(
    db,
    ctx,
    {
      action: "confirm_document",
      entity: "document",
      schema: confirmDocumentInput,
      entityIdOf: (i) => i.document_id,
      async run(tx, i) {
        const st = await tx.query<{ status: string; doc_date: string | Date | null }>(
          `select status, to_char(doc_date, 'YYYY-MM-DD') as doc_date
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
        if (estado.status !== "pending") {
          throw new DomainError("INVALID_STATE", "O documento não está pendente de confirmação.");
        }
        const ex = await tx.query<{ raw: unknown }>(
          `select raw from arquivo.document_extraction
            where document_id = $1 order by created_at desc, id desc limit 1`,
          [i.document_id],
        );
        if (!ex.rows[0]) {
          throw new DomainError("INVALID_STATE", "O documento não tem extração para confirmar.");
        }
        const ext = lerExtracao(ex.rows[0].raw);
        const confirmedAt = agora(ctx);
        for (const m of ext.markers) {
          await tx.query(
            `insert into factos.lab_marker
               (document_id, marker, value, value_text, unit_original, value_converted,
                unit_converted, ref_low, ref_high, ref_text, collected_on, confirmed_at)
             values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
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
            ],
          );
        }
        await tx.query(
          `update factos.document_status
              set status = 'confirmed', confirmed_at = $2, updated_at = now()
            where document_id = $1`,
          [i.document_id, confirmedAt],
        );
        return {
          result: { document_id: i.document_id, markers_confirmed: ext.markers.length },
          entityId: i.document_id,
          fields: ["status", "confirmed_at", "lab_marker"],
        };
      },
    },
    { document_id: documentId },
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
  /** Calculado no SQL: abaixo de ref_low, acima de ref_high, ou null (dentro ou sem referência). */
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
            s.lab, m.origin,
            case when m.value is not null and m.ref_low is not null and m.value < m.ref_low then 'low'
                 when m.value is not null and m.ref_high is not null and m.value > m.ref_high then 'high'
            end as out_of_range
       from factos.lab_marker m
       join factos.document_status s on s.document_id = m.document_id and s.status = 'confirmed'
       join arquivo.document d on d.id = m.document_id
      where m.superseded_by is null
        and ($1::text is null or m.marker = $1)
        and ($2::date is null or m.collected_on >= $2)
        and ($3::date is null or m.collected_on <= $3)
      order by m.collected_on, m.marker, m.confirmed_at, m.id`,
    [marker ?? null, from ?? null, to ?? null],
  );
  return r.rows;
}
