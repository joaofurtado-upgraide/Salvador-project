// Escrita do perfil e da medicação. A medicação só se acrescenta ou pára, nunca se apaga.
// Sem mudanças efetivas não se grava nada em factos; fica uma linha de auditoria com fields [].
import { z } from "zod";
import type { Queryable } from "../db/db.js";
import { runWrite } from "./audit.js";
import { DomainError } from "./errors.js";
import { normalizarNome } from "./names.js";
import { lisbonDay } from "./time.js";
import type { Ctx, Db } from "./types.js";
import { agora } from "./types.js";

const medicationAdd = z.strictObject({
  name: z.string().trim().min(1).max(120).describe("Nome do medicamento."),
  dose: z.string().trim().min(1).max(120).describe('Dose (ex.: "5 mg").'),
  schedule: z.string().trim().min(1).max(200).describe('Horário (ex.: "de manhã").'),
  started_on: z.iso.date().optional().describe("Dia de início, YYYY-MM-DD (opcional)."),
});

const medicationStop = z.strictObject({
  id: z.uuid().describe("Id do medicamento (de get_profile)."),
  stopped_on: z.iso.date().optional().describe("Dia em que parou, YYYY-MM-DD. Omissão: hoje."),
});

export const updateProfileInput = z.strictObject({
  birth_date: z.iso.date().optional().describe("Data de nascimento, YYYY-MM-DD."),
  sex: z.string().trim().min(1).max(40).optional().describe("Sexo (texto curto)."),
  height_cm: z.number().min(30).max(260).optional().describe("Altura em cm."),
  weight_kg: z.number().min(2).max(500).optional().describe("Peso em kg."),
  history: z.string().trim().min(1).max(5000).optional().describe("Historial clínico, em texto."),
  goals: z.string().trim().min(1).max(2000).optional().describe("Objetivos de saúde, em texto."),
  medication_add: z
    .array(medicationAdd)
    .max(20)
    .optional()
    .describe("Medicação a acrescentar (nunca substitui a existente)."),
  medication_stop: z
    .array(medicationStop)
    .max(20)
    .optional()
    .describe("Medicação a parar (fica no histórico, nunca é apagada)."),
});

const CAMPOS = ["birth_date", "sex", "height_cm", "weight_kg", "history", "goals"] as const;
type Campo = (typeof CAMPOS)[number];

interface PerfilRow {
  birth_date: string | null;
  sex: string | null;
  height_cm: number | null;
  weight_kg: number | null;
  history: string | null;
  goals: string | null;
}

export interface UpdateProfileResult {
  changed: boolean;
  changed_fields: string[];
  medication_added: Array<{ id: string; name: string; dose: string; schedule: string }>;
  medication_stopped: Array<{ id: string; name: string; stopped_on: string }>;
  summary_pt: string;
}

export function updateProfile(db: Db, ctx: Ctx, input: unknown): Promise<UpdateProfileResult> {
  return runWrite(
    db,
    ctx,
    {
      action: "update_profile",
      entity: "profile",
      schema: updateProfileInput,
      async run(tx: Queryable, i) {
        const hoje = lisbonDay(agora(ctx));
        const atual = (
          await tx.query<PerfilRow>(
            `select birth_date::text as birth_date, sex, height_cm, weight_kg, history, goals
               from factos.profile where id = 1 for update`,
          )
        ).rows[0];

        const alterados: Campo[] = CAMPOS.filter(
          (c) => i[c] !== undefined && (atual === undefined || atual[c] !== i[c]),
        );
        if (alterados.length > 0) {
          const novo = { ...(atual ?? {}) } as Record<string, unknown>;
          for (const c of alterados) novo[c] = i[c];
          await tx.query(
            `insert into factos.profile
               (id, birth_date, sex, height_cm, weight_kg, history, goals, origin, updated_at)
             values (1, $1, $2, $3, $4, $5, $6, 'voz', $7)
             on conflict (id) do update set
               birth_date = excluded.birth_date, sex = excluded.sex,
               height_cm = excluded.height_cm, weight_kg = excluded.weight_kg,
               history = excluded.history, goals = excluded.goals,
               origin = 'voz', updated_at = excluded.updated_at`,
            [
              novo["birth_date"] ?? null,
              novo["sex"] ?? null,
              novo["height_cm"] ?? null,
              novo["weight_kg"] ?? null,
              novo["history"] ?? null,
              novo["goals"] ?? null,
              agora(ctx),
            ],
          );
        }

        const adicionados: UpdateProfileResult["medication_added"] = [];
        const repetidos: string[] = [];
        const ativos = (
          i.medication_add && i.medication_add.length > 0
            ? await tx.query<{ name: string }>(
                "select name from factos.medication where stopped_on is null",
              )
            : { rows: [] as Array<{ name: string }> }
        ).rows.map((n) => normalizarNome(n.name));
        for (const m of i.medication_add ?? []) {
          // Idempotente: o mesmo nome (normalizado) já ativo não se acrescenta outra vez.
          const nome = normalizarNome(m.name);
          if (ativos.includes(nome)) {
            repetidos.push(m.name);
            continue;
          }
          ativos.push(nome);
          const r = await tx.query<{ id: string }>(
            `insert into factos.medication (name, dose, schedule, started_on, origin)
             values ($1, $2, $3, $4, 'voz') returning id`,
            [m.name, m.dose, m.schedule, m.started_on ?? null],
          );
          adicionados.push({
            id: (r.rows[0] as { id: string }).id,
            name: m.name,
            dose: m.dose,
            schedule: m.schedule,
          });
        }

        const parados: UpdateProfileResult["medication_stopped"] = [];
        for (const m of i.medication_stop ?? []) {
          const r = await tx.query<{ name: string; stopped_on: string | null }>(
            `select name, stopped_on::text as stopped_on from factos.medication
              where id = $1 for update`,
            [m.id],
          );
          const linha = r.rows[0];
          if (!linha) throw new DomainError("NOT_FOUND", "Medicamento não encontrado.");
          if (linha.stopped_on !== null) continue; // já parado: nada a fazer
          const dia = m.stopped_on ?? hoje;
          await tx.query("update factos.medication set stopped_on = $2 where id = $1", [m.id, dia]);
          parados.push({ id: m.id, name: linha.name, stopped_on: dia });
        }

        const fields = [
          ...alterados,
          ...(adicionados.length > 0 ? ["medication_add"] : []),
          ...(parados.length > 0 ? ["medication_stop"] : []),
        ];
        const frases = [
          ...(alterados.length > 0 ? [`perfil atualizado (${alterados.join(", ")})`] : []),
          ...adicionados.map((m) => `medicação acrescentada: ${m.name} ${m.dose}, ${m.schedule}`),
          ...parados.map((m) => `medicação parada: ${m.name} desde ${m.stopped_on}`),
          ...repetidos.map((n) => `${n} já estava na medicação ativa, não foi repetida`),
        ];
        return {
          result: {
            changed: fields.length > 0,
            changed_fields: alterados,
            medication_added: adicionados,
            medication_stopped: parados,
            summary_pt: frases.length > 0 ? `${frases.join("; ")}.` : "Perfil sem alterações.",
          },
          entityId: null,
          fields,
        };
      },
    },
    input,
  );
}
