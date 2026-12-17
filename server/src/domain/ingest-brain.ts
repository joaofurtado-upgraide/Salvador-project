// Ingestão de factos de configuração (perfil, médicos, medicação, suplementos, tomas) e de
// documentos no arquivo. Em lote, com auditoria só dos nomes dos campos. Usado pelo seed.

import { z } from "zod";
import type { Db } from "../db/db.js";
import { runWrite } from "./audit.js";
import { doctorKeys, normalizarLingua } from "./doctors.js";
import { DomainError } from "./errors.js";
import type { Ctx } from "./types.js";

const BLOCOS = ["manha", "almoco", "jantar", "noite"] as const;

export const doctorInput = z.strictObject({
  name: z.string().trim().min(1),
  specialty: z.string().nullable(),
  language: z
    .string()
    .nullable()
    .transform((v, c) => {
      if (v === null) return null;
      const l = normalizarLingua(v);
      if (l === null) c.addIssue({ code: "custom", message: "Língua deve ser pt, en, es ou fr." });
      return l;
    }),
});

/** Devolve os ids pela mesma ordem. */
export function ingestDoctors(
  db: Db,
  ctx: Ctx,
  doctors: z.input<typeof doctorInput>[],
): Promise<string[]> {
  return runWrite(
    db,
    ctx,
    {
      action: "ingest_doctors",
      entity: "doctor",
      schema: z.array(doctorInput),
      async run(tx, input) {
        const ids: string[] = [];
        for (const d of input) {
          const k = doctorKeys(d.name, d.specialty);
          // Par repetido: recusa (em vez de reutilizar), para o seed não esconder dados maus.
          const r = await tx
            .query<{ id: string }>(
              `insert into factos.doctor (name, specialty, language, name_key, specialty_key)
               values ($1, $2, $3, $4, $5) returning id`,
              [d.name, d.specialty, d.language, k.name_key, k.specialty_key],
            )
            .catch((e: unknown) => {
              if ((e as { code?: string }).code === "23505") {
                throw new DomainError(
                  "DUPLICATE",
                  "Médico repetido: já existe o mesmo nome com a mesma especialidade.",
                );
              }
              throw e;
            });
          ids.push((r.rows[0] as { id: string }).id);
        }
        return { result: ids, entityId: null, fields: ["name", "specialty", "language"] };
      },
    },
    doctors,
  );
}

export const profileInput = z.strictObject({
  birth_date: z.iso.date(),
  sex: z.string().min(1),
  height_cm: z.number().positive(),
  weight_kg: z.number().positive(),
  history: z.string().nullable(),
  goals: z.string().nullable(),
  origin: z.string().min(1),
});

export function setProfile(db: Db, ctx: Ctx, input: z.input<typeof profileInput>): Promise<void> {
  return runWrite(
    db,
    ctx,
    {
      action: "set_profile",
      entity: "profile",
      schema: profileInput,
      async run(tx, i) {
        await tx.query(
          `insert into factos.profile (id, birth_date, sex, height_cm, weight_kg, history, goals, origin)
           values (1, $1, $2, $3, $4, $5, $6, $7)
           on conflict (id) do update
             set birth_date = excluded.birth_date, sex = excluded.sex, height_cm = excluded.height_cm,
                 weight_kg = excluded.weight_kg, history = excluded.history, goals = excluded.goals,
                 origin = excluded.origin, updated_at = now()`,
          [i.birth_date, i.sex, i.height_cm, i.weight_kg, i.history, i.goals, i.origin],
        );
        return {
          result: undefined,
          entityId: "1",
          fields: ["birth_date", "sex", "height_cm", "weight_kg", "history", "goals", "origin"],
        };
      },
    },
    input,
  );
}

export const medicationInput = z.strictObject({
  name: z.string().trim().min(1),
  dose: z.string().nullable(),
  schedule: z.string().nullable(),
  started_on: z.iso.date().nullable(),
  origin: z.string().min(1),
});

export function addMedications(
  db: Db,
  ctx: Ctx,
  items: z.input<typeof medicationInput>[],
): Promise<number> {
  return runWrite(
    db,
    ctx,
    {
      action: "add_medications",
      entity: "medication",
      schema: z.array(medicationInput),
      async run(tx, input) {
        for (const m of input) {
          await tx.query(
            `insert into factos.medication (name, dose, schedule, started_on, origin)
             values ($1, $2, $3, $4, $5)`,
            [m.name, m.dose, m.schedule, m.started_on, m.origin],
          );
        }
        return {
          result: input.length,
          entityId: null,
          fields: ["name", "dose", "schedule", "started_on", "origin"],
        };
      },
    },
    items,
  );
}

const blocoSchema = z.enum(BLOCOS);

export const supplementPlanInput = z.strictObject({
  name: z.string().trim().min(1),
  reason: z.string().nullable(),
  started_on: z.iso.date(),
  origin: z.string().min(1),
  versions: z
    .array(
      z.strictObject({
        valid_from: z.iso.date(),
        valid_to: z.iso.date().nullable(),
        dose: z.string().min(1),
        form: z.string().nullable(),
        block: blocoSchema,
        with_food: z.boolean().nullable(),
      }),
    )
    .min(1),
  changes: z.array(
    z.strictObject({
      change_type: z.enum(["start", "dose", "time", "form", "stop", "resume"]),
      field: z.string().nullable(),
      before: z.unknown(),
      after: z.unknown(),
      effective_date: z.iso.date(),
    }),
  ),
});

/** Cria suplementos com as suas versões e mudanças. Devolve os ids pela mesma ordem. */
export function ingestSupplements(
  db: Db,
  ctx: Ctx,
  plans: z.input<typeof supplementPlanInput>[],
): Promise<string[]> {
  return runWrite(
    db,
    ctx,
    {
      action: "ingest_supplements",
      entity: "supplement",
      schema: z.array(supplementPlanInput),
      async run(tx, input) {
        const ids: string[] = [];
        for (const s of input) {
          const r = await tx.query<{ id: string }>(
            `insert into factos.supplement (name, reason, started_on, origin)
             values ($1, $2, $3, $4) returning id`,
            [s.name, s.reason, s.started_on, s.origin],
          );
          const id = (r.rows[0] as { id: string }).id;
          ids.push(id);
          for (const v of s.versions) {
            await tx.query(
              `insert into factos.supplement_version
                 (supplement_id, valid_from, valid_to, dose, form, block, with_food)
               values ($1, $2, $3, $4, $5, $6, $7)`,
              [id, v.valid_from, v.valid_to, v.dose, v.form, v.block, v.with_food],
            );
          }
          for (const c of s.changes) {
            await tx.query(
              `insert into factos.supplement_change
                 (supplement_id, change_type, field, before, after, effective_date, origin)
               values ($1, $2, $3, $4::jsonb, $5::jsonb, $6, $7)`,
              [
                id,
                c.change_type,
                c.field,
                c.before === null || c.before === undefined ? null : JSON.stringify(c.before),
                JSON.stringify(c.after),
                c.effective_date,
                s.origin,
              ],
            );
          }
        }
        return {
          result: ids,
          entityId: null,
          fields: [
            "name",
            "reason",
            "started_on",
            "origin",
            "supplement_version",
            "supplement_change",
          ],
        };
      },
    },
    plans,
  );
}

export const intakeInput = z.strictObject({
  supplement_id: z.uuid(),
  day: z.iso.date(),
  block: blocoSchema,
  status: z.enum(["taken", "not_taken", "no_answer"]),
  answered_at: z.iso.datetime({ offset: true }).nullable(),
});

export function ingestIntakes(
  db: Db,
  ctx: Ctx,
  rows: z.input<typeof intakeInput>[],
): Promise<number> {
  return runWrite(
    db,
    ctx,
    {
      action: "ingest_intakes",
      entity: "intake",
      schema: z.array(intakeInput),
      async run(tx, input) {
        if (input.length > 0) {
          await tx.query(
            `insert into factos.intake (supplement_id, day, block, status, answered_at)
             select x.supplement_id, x.day, x.block, x.status, x.answered_at
               from jsonb_to_recordset($1::jsonb) as x(
                      supplement_id uuid, day date, block text, status text, answered_at timestamptz)
             on conflict (supplement_id, day, block) do update
               set status = excluded.status, answered_at = excluded.answered_at`,
            [JSON.stringify(input)],
          );
        }
        return {
          result: input.length,
          entityId: null,
          fields: ["supplement_id", "day", "block", "status", "answered_at"],
        };
      },
    },
    rows,
  );
}

export const documentInput = z.strictObject({
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
  storage_driver: z.enum(["drive", "s3", "seed"]),
  filename: z.string().nullable(),
  mime_type: z.string().nullable(),
  size_bytes: z.number().int().nonnegative().nullable(),
  origin: z.enum(["atalho", "artefacto", "drive", "conversa", "seed"]),
  received_at: z.iso.datetime({ offset: true }),
  archive_text: z
    .strictObject({
      language: z.string().min(1),
      title: z.string().nullable(),
      summary_pt: z.string().nullable(),
      tags: z.array(z.string()),
      body: z.string().min(1),
    })
    .nullable(),
});

/** Regista um documento no arquivo (e o seu texto, se houver). Devolve o id. */
export function ingestDocument(
  db: Db,
  ctx: Ctx,
  input: z.input<typeof documentInput>,
): Promise<string> {
  return runWrite(
    db,
    ctx,
    {
      action: "ingest_document",
      entity: "document",
      schema: documentInput,
      async run(tx, i) {
        const r = await tx.query<{ id: string }>(
          `insert into arquivo.document
             (sha256, storage_driver, filename, mime_type, size_bytes, origin, received_at)
           values ($1, $2, $3, $4, $5, $6, $7) returning id`,
          [
            i.sha256,
            i.storage_driver,
            i.filename,
            i.mime_type,
            i.size_bytes,
            i.origin,
            i.received_at,
          ],
        );
        const id = (r.rows[0] as { id: string }).id;
        const fields = [
          "sha256",
          "storage_driver",
          "filename",
          "mime_type",
          "size_bytes",
          "origin",
        ];
        if (i.archive_text) {
          const t = i.archive_text;
          await tx.query(
            `insert into arquivo.archive_text (document_id, language, title, summary_pt, tags, body)
             values ($1, $2, $3, $4, $5, $6)`,
            [id, t.language, t.title, t.summary_pt, t.tags, t.body],
          );
          fields.push("archive_text");
        }
        return { result: id, entityId: id, fields };
      },
    },
    input,
  );
}

export const linkDocumentInput = z.strictObject({
  document_id: z.uuid(),
  doctor_id: z.uuid().nullable(),
  specialty: z.string().nullable(),
});

/** Associa o médico e a especialidade a um documento que já tem estado. */
export function linkDocumentContext(
  db: Db,
  ctx: Ctx,
  input: z.input<typeof linkDocumentInput>,
): Promise<void> {
  return runWrite(
    db,
    ctx,
    {
      action: "link_document_context",
      entity: "document",
      schema: linkDocumentInput,
      entityIdOf: (i) => i.document_id,
      async run(tx, i) {
        const r = await tx.query(
          `update factos.document_status set doctor_id = $2, specialty = $3, updated_at = now()
            where document_id = $1`,
          [i.document_id, i.doctor_id, i.specialty],
        );
        if (!r.rowCount) throw new DomainError("NOT_FOUND", "O documento ainda não tem estado.");
        return { result: undefined, entityId: i.document_id, fields: ["doctor_id", "specialty"] };
      },
    },
    input,
  );
}
