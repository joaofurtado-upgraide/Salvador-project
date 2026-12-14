// Escritas de suplementos: acrescentar, alterar (com versões), parar e mudar a hora de um bloco.
// O histórico só cresce: factos.supplement_change nunca é editada nem apagada.
import { z } from "zod";
import type { Queryable } from "../db/db.js";
import { runWrite } from "./audit.js";
import { DomainError } from "./errors.js";
import { summarizeSupplementChange, type SupplementChangeRow } from "./supplement-summary.js";
import { lisbonDay } from "./time.js";
import type { Db, Ctx } from "./types.js";
import { agora } from "./types.js";

export const SUPPLEMENT_BLOCKS = ["manha", "almoco", "jantar", "noite"] as const;
const ORIGENS = ["voz", "atalho", "setup"] as const;

const DESC_BLOCK = "Bloco do dia: manha, almoco, jantar ou noite.";
const DESC_FROM =
  "Dia em que a mudança começa a valer, YYYY-MM-DD. Omissão: hoje. 'Amanhã' é o dia seguinte.";
const origin = z.enum(ORIGENS).default("voz");

// --- Esquemas (anunciado = campos; entrada = campos + origem, que o canal define) ----------------

const addShape = {
  name: z.string().trim().min(1).max(120).describe("Nome do suplemento (ex.: Magnésio)."),
  dose: z.string().trim().min(1).max(120).describe('Dose por toma (ex.: "200 mg", "2 cápsulas").'),
  form: z
    .string()
    .trim()
    .min(1)
    .max(60)
    .optional()
    .describe("Forma (cápsula, comprimido, gotas…)."),
  block: z.enum(SUPPLEMENT_BLOCKS).describe(DESC_BLOCK),
  with_food: z.boolean().optional().describe("Tomar com comida (true) ou sem (false). Opcional."),
  reminder_delay_min: z
    .number()
    .int()
    .min(15)
    .max(720)
    .optional()
    .describe("Minutos entre a hora do bloco e o lembrete (15 a 720). Omissão: 60."),
  reason: z.string().trim().min(1).max(300).optional().describe("Motivo, em poucas palavras."),
  started_on: z.iso.date().optional().describe("Dia de início, YYYY-MM-DD. Omissão: hoje."),
};
export const addSupplementAdvertisedInput = z.strictObject(addShape);
export const addSupplementInput = addSupplementAdvertisedInput.extend({ origin });

const updateShape = {
  id: z.uuid().describe("Id do suplemento (de get_supplements)."),
  dose: z.string().trim().min(1).max(120).optional().describe("Nova dose por toma."),
  form: z.string().trim().min(1).max(60).optional().describe("Nova forma."),
  block: z.enum(SUPPLEMENT_BLOCKS).optional().describe(`Novo bloco do dia. ${DESC_BLOCK}`),
  with_food: z
    .boolean()
    .optional()
    .describe("Passa a ser tomado com comida (true) ou sem (false)."),
  reminder_delay_min: z
    .number()
    .int()
    .min(15)
    .max(720)
    .optional()
    .describe("Novo atraso do lembrete em minutos (15 a 720)."),
  effective_from: z.iso.date().optional().describe(DESC_FROM),
};
export const updateSupplementAdvertisedInput = z.strictObject(updateShape);
export const updateSupplementInput = updateSupplementAdvertisedInput.extend({ origin });

const stopShape = {
  id: z.uuid().describe("Id do suplemento (de get_supplements)."),
  stopped_on: z.iso
    .date()
    .optional()
    .describe("Primeiro dia sem o suplemento, YYYY-MM-DD. Omissão: hoje."),
  reason: z.string().trim().min(1).max(300).optional().describe("Motivo de parar."),
};
export const stopSupplementAdvertisedInput = z.strictObject(stopShape);
export const stopSupplementInput = stopSupplementAdvertisedInput.extend({ origin });

export const setBlockTimeInput = z.strictObject({
  block: z.enum(SUPPLEMENT_BLOCKS).describe(DESC_BLOCK),
  time: z
    .string()
    .regex(/^([01]\d|2[0-3]):[0-5]\d$/, "tem de ser HH:MM (24 horas)")
    .describe("Hora do bloco em HH:MM, hora de Lisboa (ex.: 13:00)."),
});

// --- Utilitários ---------------------------------------------------------------------------

const dataPt = (iso: string): string => iso.split("-").reverse().join("/");

/** Para comparar nomes sem distinguir maiúsculas nem acentos. */
const normalizarNome = (s: string): string =>
  s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/\s+/g, " ").trim();

async function etiquetasBlocos(q: Queryable): Promise<Map<string, string>> {
  const r = await q.query<{ key: string; label_pt: string }>(
    "select key, label_pt from factos.supplement_block",
  );
  return new Map(r.rows.map((b) => [b.key, b.label_pt]));
}

export interface SupplementVersion {
  valid_from: string;
  valid_to: string | null;
  dose: string;
  form: string | null;
  block: string;
  with_food: boolean | null;
  reminder_delay_min: number;
}

const COLUNAS_VERSAO = `valid_from::text as valid_from, valid_to::text as valid_to, dose, form, block,
  with_food, reminder_delay_min`;

interface SuplementoLinha {
  id: string;
  name: string;
  stopped_on: string | null;
}

async function carregarSuplemento(tx: Queryable, id: string): Promise<SuplementoLinha> {
  // for update: serializa alterações concorrentes ao mesmo suplemento.
  const r = await tx.query<SuplementoLinha>(
    "select id, name, stopped_on::text as stopped_on from factos.supplement where id = $1 for update",
    [id],
  );
  const s = r.rows[0];
  if (!s) throw new DomainError("NOT_FOUND", "Não encontrei esse suplemento.");
  return s;
}

async function versaoAberta(tx: Queryable, id: string): Promise<SupplementVersion> {
  const r = await tx.query<SupplementVersion>(
    `select ${COLUNAS_VERSAO} from factos.supplement_version
      where supplement_id = $1 and valid_to is null`,
    [id],
  );
  const v = r.rows[0];
  if (!v) throw new DomainError("INVALID_STATE", "Este suplemento não tem uma versão em vigor.");
  return v;
}

// --- addSupplement ---------------------------------------------------------------------------

export interface AddSupplementResult {
  id: string;
  name: string;
  dose: string;
  form: string | null;
  block: string;
  with_food: boolean | null;
  reminder_delay_min: number;
  reason: string | null;
  started_on: string;
  summary_pt: string;
}

export function addSupplement(db: Db, ctx: Ctx, input: unknown): Promise<AddSupplementResult> {
  return runWrite(
    db,
    ctx,
    {
      action: "add_supplement",
      entity: "supplement",
      schema: addSupplementInput,
      async run(tx, i) {
        const startedOn = i.started_on ?? lisbonDay(agora(ctx));
        const nomes = await tx.query<{ name: string }>(
          "select name from factos.supplement where stopped_on is null",
        );
        const novo = normalizarNome(i.name);
        if (nomes.rows.some((n) => normalizarNome(n.name) === novo)) {
          throw new DomainError("DUPLICATE", "Já existe um suplemento ativo com esse nome.");
        }
        const s = await tx.query<{ id: string }>(
          `insert into factos.supplement (name, reason, started_on, origin)
           values ($1, $2, $3, $4) returning id`,
          [i.name, i.reason ?? null, startedOn, i.origin],
        );
        const id = (s.rows[0] as { id: string }).id;
        const delay = i.reminder_delay_min ?? 60;
        await tx.query(
          `insert into factos.supplement_version
             (supplement_id, valid_from, dose, form, block, with_food, reminder_delay_min)
           values ($1, $2, $3, $4, $5, $6, $7)`,
          [id, startedOn, i.dose, i.form ?? null, i.block, i.with_food ?? null, delay],
        );
        await tx.query(
          `insert into factos.supplement_change
             (supplement_id, change_type, field, before, after, effective_date, origin)
           values ($1, 'start', null, null, $2::jsonb, $3, $4)`,
          [
            id,
            JSON.stringify({
              dose: i.dose,
              form: i.form ?? null,
              block: i.block,
              with_food: i.with_food ?? null,
              reminder_delay_min: delay,
            }),
            startedOn,
            i.origin,
          ],
        );
        const sumario = summarizeSupplementChange(
          { supplement: i.name, change_type: "start", field: null, before: null, after: null },
          new Map(),
        );
        return {
          result: {
            id,
            name: i.name,
            dose: i.dose,
            form: i.form ?? null,
            block: i.block,
            with_food: i.with_food ?? null,
            reminder_delay_min: delay,
            reason: i.reason ?? null,
            started_on: startedOn,
            summary_pt: `${sumario}, a partir de ${dataPt(startedOn)}`,
          },
          entityId: id,
          fields: [
            "name",
            "dose",
            "block",
            "started_on",
            "origin",
            ...(i.form !== undefined ? ["form"] : []),
            ...(i.with_food !== undefined ? ["with_food"] : []),
            ...(i.reminder_delay_min !== undefined ? ["reminder_delay_min"] : []),
            ...(i.reason !== undefined ? ["reason"] : []),
          ],
        };
      },
    },
    input,
  );
}

// --- updateSupplement --------------------------------------------------------------------------

type CampoVersao = "dose" | "form" | "block" | "with_food" | "reminder_delay_min";
const CAMPOS: ReadonlyArray<{ campo: CampoVersao; tipo: SupplementChangeRow["change_type"] }> = [
  { campo: "dose", tipo: "dose" },
  { campo: "block", tipo: "time" },
  { campo: "form", tipo: "form" },
  { campo: "with_food", tipo: "food" },
  { campo: "reminder_delay_min", tipo: "reminder" },
];

export interface UpdateSupplementResult {
  id: string;
  name: string;
  changed: boolean;
  version: SupplementVersion;
  summary_pt: string;
}

export function updateSupplement(
  db: Db,
  ctx: Ctx,
  input: unknown,
): Promise<UpdateSupplementResult> {
  return runWrite<typeof updateSupplementInput, UpdateSupplementResult>(
    db,
    ctx,
    {
      action: "update_supplement",
      entity: "supplement",
      schema: updateSupplementInput,
      entityIdOf: (i) => i.id,
      async run(tx, i) {
        const sup = await carregarSuplemento(tx, i.id);
        if (sup.stopped_on !== null) {
          throw new DomainError(
            "INVALID_STATE",
            "Este suplemento está parado. Não o posso alterar.",
          );
        }
        const aberta = await versaoAberta(tx, i.id);
        const alterados = CAMPOS.filter(
          ({ campo }) => i[campo] !== undefined && i[campo] !== aberta[campo],
        );
        if (alterados.length === 0) {
          return {
            result: {
              id: sup.id,
              name: sup.name,
              changed: false,
              version: aberta,
              summary_pt: `${sup.name}: sem alterações.`,
            },
            entityId: sup.id,
            fields: [],
          };
        }
        const efetiva = i.effective_from ?? lisbonDay(agora(ctx));
        if (efetiva < aberta.valid_from) {
          throw new DomainError(
            "INVALID_STATE",
            `A versão em vigor começa a ${dataPt(aberta.valid_from)}; a mudança não pode valer de antes disso.`,
          );
        }
        const nova: SupplementVersion = { ...aberta, valid_from: efetiva, valid_to: null };
        for (const { campo } of alterados) {
          (nova as unknown as Record<string, unknown>)[campo] = i[campo];
        }
        if (efetiva === aberta.valid_from) {
          await tx.query(
            `update factos.supplement_version
                set dose = $2, form = $3, block = $4, with_food = $5, reminder_delay_min = $6
              where supplement_id = $1 and valid_to is null`,
            [sup.id, nova.dose, nova.form, nova.block, nova.with_food, nova.reminder_delay_min],
          );
        } else {
          await tx.query(
            "update factos.supplement_version set valid_to = $2 where supplement_id = $1 and valid_to is null",
            [sup.id, efetiva],
          );
          await tx.query(
            `insert into factos.supplement_version
               (supplement_id, valid_from, dose, form, block, with_food, reminder_delay_min)
             values ($1, $2, $3, $4, $5, $6, $7)`,
            [
              sup.id,
              efetiva,
              nova.dose,
              nova.form,
              nova.block,
              nova.with_food,
              nova.reminder_delay_min,
            ],
          );
        }
        const etiquetas = await etiquetasBlocos(tx);
        const frases: string[] = [];
        for (const { campo, tipo } of alterados) {
          const before = { [campo]: aberta[campo] };
          const after = { [campo]: nova[campo] };
          await tx.query(
            `insert into factos.supplement_change
               (supplement_id, change_type, field, before, after, effective_date, origin)
             values ($1, $2, $3, $4::jsonb, $5::jsonb, $6, $7)`,
            [sup.id, tipo, campo, JSON.stringify(before), JSON.stringify(after), efetiva, i.origin],
          );
          frases.push(
            summarizeSupplementChange(
              { supplement: sup.name, change_type: tipo, field: campo, before, after },
              etiquetas,
            ),
          );
        }
        return {
          result: {
            id: sup.id,
            name: sup.name,
            changed: true,
            version: nova,
            summary_pt: `${frases.join("; ")}, a partir de ${dataPt(efetiva)}`,
          },
          entityId: sup.id,
          fields: [...alterados.map((a) => a.campo), "effective_from"],
        };
      },
    },
    input,
  );
}

// --- stopSupplement ----------------------------------------------------------------------------

export interface StopSupplementResult {
  id: string;
  name: string;
  stopped_on: string;
  already_stopped: boolean;
  summary_pt: string;
}

export function stopSupplement(db: Db, ctx: Ctx, input: unknown): Promise<StopSupplementResult> {
  return runWrite<typeof stopSupplementInput, StopSupplementResult>(
    db,
    ctx,
    {
      action: "stop_supplement",
      entity: "supplement",
      schema: stopSupplementInput,
      entityIdOf: (i) => i.id,
      async run(tx, i) {
        const sup = await carregarSuplemento(tx, i.id);
        const nome = sup.name.replace(/\s*\(.*\)\s*$/, "");
        if (sup.stopped_on !== null) {
          return {
            result: {
              id: sup.id,
              name: sup.name,
              stopped_on: sup.stopped_on,
              already_stopped: true,
              summary_pt: `${nome}: já estava parado desde ${dataPt(sup.stopped_on)}.`,
            },
            entityId: sup.id,
            fields: [],
          };
        }
        const dia = i.stopped_on ?? lisbonDay(agora(ctx));
        const aberta = await versaoAberta(tx, i.id);
        if (dia < aberta.valid_from) {
          throw new DomainError(
            "INVALID_STATE",
            `A versão em vigor começa a ${dataPt(aberta.valid_from)}; não posso parar antes disso.`,
          );
        }
        await tx.query(
          "update factos.supplement_version set valid_to = $2 where supplement_id = $1 and valid_to is null",
          [sup.id, dia],
        );
        await tx.query("update factos.supplement set stopped_on = $2 where id = $1", [sup.id, dia]);
        await tx.query(
          `insert into factos.supplement_change
             (supplement_id, change_type, field, before, after, effective_date, origin)
           values ($1, 'stop', null, null, $2::jsonb, $3, $4)`,
          [sup.id, JSON.stringify(i.reason ? { reason: i.reason } : {}), dia, i.origin],
        );
        return {
          result: {
            id: sup.id,
            name: sup.name,
            stopped_on: dia,
            already_stopped: false,
            summary_pt: `${nome}: parado, a partir de ${dataPt(dia)}`,
          },
          entityId: sup.id,
          fields: ["stopped_on", "supplement_version", "supplement_change"],
        };
      },
    },
    input,
  );
}

// --- setBlockTime ------------------------------------------------------------------------------

export interface SetBlockTimeResult {
  block: string;
  label: string;
  time: string;
  summary_pt: string;
}

export function setBlockTime(db: Db, ctx: Ctx, input: unknown): Promise<SetBlockTimeResult> {
  return runWrite(
    db,
    ctx,
    {
      action: "set_block_time",
      entity: "supplement_block",
      schema: setBlockTimeInput,
      entityIdOf: () => null,
      async run(tx, i) {
        const r = await tx.query<{ label: string }>(
          "update factos.supplement_block set time = $2 where key = $1 returning label_pt as label",
          [i.block, i.time],
        );
        const linha = r.rows[0];
        if (!linha) throw new DomainError("NOT_FOUND", "Não encontrei esse bloco.");
        return {
          result: {
            block: i.block,
            label: linha.label,
            time: i.time,
            summary_pt: `${linha.label}: hora do bloco passa a ser ${i.time}.`,
          },
          entityId: null,
          fields: ["time"],
        };
      },
    },
    input,
  );
}
