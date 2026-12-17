// Médicos (factos.doctor): guardar e ler. Um médico é identificado pelo nome normalizado
// (sem acentos, minúsculas, espaços colapsados) mais a especialidade, por isso repetir o mesmo
// médico atualiza-o em vez de o duplicar. Nada se apaga.
import { z } from "zod";
import type { Queryable } from "../db/db.js";
import { runWrite, type WriteResult } from "./audit.js";
import { DomainError } from "./errors.js";
import { normalizarNome } from "./names.js";
import type { Ctx, Db } from "./types.js";

/** Línguas que o dossiê sabe usar. */
export const DOCTOR_LANGUAGES = ["pt", "en", "es", "fr"] as const;

/** "pt-PT" e "EN" dão "pt" e "en"; qualquer outra coisa ("Inglês") dá null. Igual à migração 0020. */
export function normalizarLingua(v: string): (typeof DOCTOR_LANGUAGES)[number] | null {
  const m = /^(pt|en|es|fr)([-_].*)?$/.exec(v.trim().toLowerCase());
  return m ? (m[1] as (typeof DOCTOR_LANGUAGES)[number]) : null;
}

const texto = (max: number) => z.string().trim().min(1).max(max);

export const upsertDoctorInput = z.strictObject({
  id: z.uuid().optional().describe("Id do médico (de get_profile), para corrigir um já guardado."),
  name: texto(120).describe('Nome do médico (ex.: "Dra. Ana Silva").'),
  specialty: texto(120).optional().describe('Especialidade (ex.: "cardiologia").'),
  language: z
    .enum(DOCTOR_LANGUAGES)
    .optional()
    .describe("Língua do médico para o dossiê e o email: pt, en, es ou fr."),
  email: z
    .email()
    .max(254)
    .transform((e) => e.toLowerCase())
    .optional()
    .describe("Email do médico."),
  clinic: texto(160).optional().describe("Clínica ou hospital."),
});

export interface Doctor {
  id: string;
  name: string;
  specialty: string | null;
  language: string | null;
  email: string | null;
  clinic: string | null;
}

export interface UpsertDoctorResult {
  id: string;
  created: boolean;
  changed: boolean;
  changed_fields: string[];
  doctor: Doctor;
  summary_pt: string;
}

const COLUNAS = "id, name, specialty, language, email, clinic";
const CAMPOS = ["name", "specialty", "language", "email", "clinic"] as const;

/** Um médico por id, ou null. O dossiê lê o nome, a especialidade e a língua daqui. */
export async function getDoctor(q: Queryable, id: string): Promise<Doctor | null> {
  const r = await q.query<Doctor>(`select ${COLUNAS} from factos.doctor where id = $1`, [id]);
  return r.rows[0] ?? null;
}

export async function listDoctors(q: Queryable): Promise<Doctor[]> {
  const r = await q.query<Doctor>(`select ${COLUNAS} from factos.doctor order by name, id`);
  return r.rows;
}

/** Chaves de deduplicação: nome e especialidade normalizados. */
export function doctorKeys(name: string, specialty: string | null | undefined) {
  return {
    name_key: normalizarNome(name),
    specialty_key: specialty ? normalizarNome(specialty) : null,
  };
}

export function upsertDoctor(db: Db, ctx: Ctx, input: unknown): Promise<UpsertDoctorResult> {
  return runWrite<typeof upsertDoctorInput, UpsertDoctorResult>(
    db,
    ctx,
    {
      action: "upsert_doctor",
      entity: "doctor",
      schema: upsertDoctorInput,
      entityIdOf: (i) => i.id ?? null,
      async run(tx, i): Promise<WriteResult<UpsertDoctorResult>> {
        let atual: Doctor | null;
        if (i.id) {
          const r = await tx.query<Doctor>(
            `select ${COLUNAS} from factos.doctor where id = $1 for update`,
            [i.id],
          );
          atual = r.rows[0] ?? null;
          if (!atual) throw new DomainError("NOT_FOUND", "Médico não encontrado.");
        } else {
          // Sem id: o par nome + especialidade identifica o médico. O índice único trata a corrida.
          const k = doctorKeys(i.name, i.specialty);
          const r = await tx.query<Doctor>(
            `select ${COLUNAS} from factos.doctor
              where name_key = $1 and coalesce(specialty_key, '') = coalesce($2, '') for update`,
            [k.name_key, k.specialty_key],
          );
          atual = r.rows[0] ?? null;
        }

        if (!atual) {
          const k = doctorKeys(i.name, i.specialty);
          const r = await tx.query<Doctor>(
            `insert into factos.doctor (name, specialty, language, email, clinic, name_key, specialty_key)
             values ($1, $2, $3, $4, $5, $6, $7) returning ${COLUNAS}`,
            [
              i.name,
              i.specialty ?? null,
              i.language ?? null,
              i.email ?? null,
              i.clinic ?? null,
              k.name_key,
              k.specialty_key,
            ],
          );
          const doctor = r.rows[0] as Doctor;
          const fields = CAMPOS.filter((c) => i[c] !== undefined);
          return {
            result: {
              id: doctor.id,
              created: true,
              changed: true,
              changed_fields: [...fields],
              doctor,
              summary_pt: `Médico guardado: ${doctor.name}${doctor.specialty ? ` (${doctor.specialty})` : ""}.`,
            },
            entityId: doctor.id,
            fields: [...fields],
          };
        }

        // Atualiza só o que veio e mudou; o que foi omitido fica como está.
        const novo = { ...atual };
        const alterados: Array<(typeof CAMPOS)[number]> = [];
        for (const c of CAMPOS) {
          // Sem id, o nome e a especialidade só servem para encontrar o médico (outra grafia
          // não o altera).
          if ((c === "name" || c === "specialty") && !i.id) continue;
          const v = i[c];
          if (v !== undefined && v !== atual[c]) {
            (novo as Record<string, unknown>)[c] = v;
            alterados.push(c);
          }
        }
        if (alterados.length > 0) {
          const k = doctorKeys(novo.name, novo.specialty);
          try {
            await tx.query(
              `update factos.doctor set name = $2, specialty = $3, language = $4, email = $5,
                      clinic = $6, name_key = $7, specialty_key = $8 where id = $1`,
              [
                atual.id,
                novo.name,
                novo.specialty,
                novo.language,
                novo.email,
                novo.clinic,
                k.name_key,
                k.specialty_key,
              ],
            );
          } catch (e) {
            if ((e as { code?: string }).code === "23505") {
              throw new DomainError(
                "DUPLICATE",
                "Já existe outro médico com esse nome e essa especialidade.",
              );
            }
            throw e;
          }
        }
        return {
          result: {
            id: atual.id,
            created: false,
            changed: alterados.length > 0,
            changed_fields: alterados,
            doctor: novo,
            summary_pt:
              alterados.length > 0
                ? `Médico atualizado: ${novo.name} (${alterados.join(", ")}).`
                : `${novo.name} já estava guardado com estes dados.`,
          },
          entityId: atual.id,
          fields: alterados,
        };
      },
    },
    input,
  );
}
