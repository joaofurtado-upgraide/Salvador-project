// Escritas das tomas de suplementos e dos avisos dos Atalhos: registar tomas (MCP e REST), fechar o
// dia ("sem resposta"), guardar os avisos emitidos e o último pedido dos Atalhos.
import { z } from "zod";
import type { Queryable } from "../db/db.js";
import { runWrite } from "./audit.js";
import { computeDue, type DueGroup } from "./due.js";
import { loadDueState } from "./due-read.js";
import { DomainError } from "./errors.js";
import { lisbonDay } from "./time.js";
import type { Ctx, Db } from "./types.js";
import { agora } from "./types.js";

export const INTAKE_BLOCKS = ["manha", "almoco", "jantar", "noite"] as const;
const dataPt = (iso: string): string => iso.split("-").reverse().join("/");

export type IntakeAnswer = "taken" | "not_taken";
const answer = z.enum(["taken", "not_taken"]);

// --- Núcleo partilhado: gravar tomas ----------------------------------------------------------

interface Alvo {
  supplement_id: string;
  name: string;
  day: string;
  block: string;
}

export interface IntakeItem {
  supplement_id: string;
  name: string;
  block: string;
  status: "taken" | "not_taken" | "no_answer";
}

/**
 * Uma linha por (suplemento, dia, bloco). `taken` substitui `not_taken` e `no_answer`;
 * `not_taken` substitui só `no_answer`, nunca `taken`. Devolve quantas linhas mudaram e o estado final.
 */
async function aplicarTomas(
  tx: Queryable,
  alvos: Alvo[],
  resposta: IntakeAnswer,
  respondidoEm: Date,
): Promise<{ recorded: number; items: IntakeItem[] }> {
  let recorded = 0;
  for (const a of alvos) {
    const r = await tx.query(
      `insert into factos.intake (supplement_id, day, block, status, answered_at)
       values ($1, $2, $3, $4, $5)
       on conflict (supplement_id, day, block) do update
         set status = excluded.status, answered_at = excluded.answered_at
       where (excluded.status = 'taken' and factos.intake.status <> 'taken')
          or (excluded.status = 'not_taken' and factos.intake.status = 'no_answer')`,
      [a.supplement_id, a.day, a.block, resposta, respondidoEm],
    );
    recorded += r.rowCount ?? 0;
  }
  const items: IntakeItem[] = [];
  for (const a of alvos) {
    const r = await tx.query<{ status: IntakeItem["status"] }>(
      "select status from factos.intake where supplement_id = $1 and day = $2 and block = $3",
      [a.supplement_id, a.day, a.block],
    );
    items.push({
      supplement_id: a.supplement_id,
      name: a.name,
      block: a.block,
      status: (r.rows[0] as { status: IntakeItem["status"] }).status,
    });
  }
  return { recorded, items };
}

const CAMPOS_TOMA = ["supplement_id", "day", "block", "status", "answered_at"];

// --- log_intake (MCP) ---------------------------------------------------------------------------

export const logIntakeInput = z
  .strictObject({
    answer: answer.describe("taken (tomou) ou not_taken (não tomou)."),
    block: z
      .enum(INTAKE_BLOCKS)
      .optional()
      .describe(
        "Bloco do dia: manha, almoco, jantar ou noite. Sozinho, aplica-se a todos os suplementos do bloco nessa data.",
      ),
    supplement_ids: z
      .array(z.uuid())
      .min(1)
      .max(50)
      .optional()
      .describe(
        'Ids dos suplementos (de get_supplements). Serve para "tomei todos menos o magnésio": passar só os que tomou.',
      ),
    date: z.iso.date().optional().describe("Dia, YYYY-MM-DD. Omissão: hoje (hora de Lisboa)."),
  })
  .refine((v) => v.block !== undefined || v.supplement_ids !== undefined, {
    message: "indica o bloco (block) ou os suplementos (supplement_ids)",
    path: ["block"],
  });

export interface LogIntakeResult {
  date: string;
  answer: IntakeAnswer;
  recorded: number;
  replayed: boolean;
  items: IntakeItem[];
  summary_pt: string;
}

async function resolverAlvos(
  tx: Queryable,
  dia: string,
  block: string | undefined,
  ids: string[] | undefined,
): Promise<Alvo[]> {
  const r = await tx.query<Alvo>(
    `select s.id as supplement_id, s.name, $1::date::text as day, v.block
       from factos.supplement s
       join factos.supplement_version v on v.supplement_id = s.id
        and v.valid_from <= $1::date and (v.valid_to is null or $1::date < v.valid_to)
       join factos.supplement_block b on b.key = v.block
      where (s.stopped_on is null or $1::date < s.stopped_on)
        and ($2::text is null or v.block = $2)
        and ($3::uuid[] is null or s.id = any($3))
      order by b.sort, s.name`,
    [dia, block ?? null, ids ?? null],
  );
  if (ids === undefined) {
    if (r.rows.length === 0) {
      throw new DomainError("NOT_FOUND", "Não há suplementos neste bloco nesse dia.");
    }
    return r.rows;
  }
  const unicos = [...new Set(ids)];
  const existentes = await tx.query<{ id: string }>(
    "select id from factos.supplement where id = any($1::uuid[])",
    [unicos],
  );
  if (existentes.rowCount !== unicos.length) {
    throw new DomainError("NOT_FOUND", "Não encontrei um dos suplementos.");
  }
  const validos = new Set(r.rows.map((a) => a.supplement_id));
  if (unicos.some((id) => !validos.has(id))) {
    throw new DomainError(
      "INVALID_STATE",
      block
        ? "Um dos suplementos não está nesse bloco (ou não estava em vigor) nesse dia."
        : "Um dos suplementos não estava em vigor nesse dia.",
    );
  }
  return r.rows;
}

export function logIntake(db: Db, ctx: Ctx, input: unknown): Promise<LogIntakeResult> {
  return runWrite<typeof logIntakeInput, LogIntakeResult>(
    db,
    ctx,
    {
      action: "log_intake",
      entity: "intake",
      schema: logIntakeInput,
      async run(tx, i) {
        const hoje = lisbonDay(agora(ctx));
        const dia = i.date ?? hoje;
        if (dia > hoje) {
          throw new DomainError(
            "VALIDATION",
            "Não posso registar tomas de um dia que ainda não chegou.",
          );
        }
        const alvos = await resolverAlvos(tx, dia, i.block, i.supplement_ids);
        const { recorded, items } = await aplicarTomas(tx, alvos, i.answer, agora(ctx));
        const etiqueta = i.block
          ? (
              await tx.query<{ label_pt: string }>(
                "select label_pt from factos.supplement_block where key = $1",
                [i.block],
              )
            ).rows[0]?.label_pt
          : undefined;
        const lista = items.map((x) => x.name).join(", ");
        const nomes = etiqueta ? `${etiqueta} (${lista})` : lista;
        const estado = i.answer === "taken" ? "tomado" : "não tomado";
        return {
          result: {
            date: dia,
            answer: i.answer,
            recorded,
            replayed: recorded === 0,
            items,
            summary_pt:
              recorded === 0
                ? `${nomes}: já estava registado, sem alterações (${dataPt(dia)}).`
                : `${nomes}: ${estado}, ${dataPt(dia)}.`,
          },
          entityId: alvos.length === 1 ? (alvos[0] as Alvo).supplement_id : null,
          fields: CAMPOS_TOMA,
        };
      },
    },
    input,
  );
}

// --- POST /v1/intake: resposta a um aviso --------------------------------------------------------

export const answerPromptBody = z.strictObject({
  prompt_id: z.string().min(1).max(100),
  answer,
  answered_at: z.iso.datetime({ offset: true }).optional(),
});

const answerPromptInput = answerPromptBody.extend({ local_day: z.iso.date() });

export interface AnswerPromptResult {
  message: string;
  recorded: number;
  next_reminder_at: string | null;
  replayed: boolean;
}

const TOMADO: Record<string, string> = {
  manha: "manhã tomada",
  almoco: "almoço tomado",
  jantar: "jantar tomado",
  noite: "noite tomada",
};

interface AvisoLinha {
  prompt_id: string;
  day: string;
  block: string;
  source: "auto" | "manual";
  answer: IntakeAnswer | null;
  answered_at: Date | null;
  issued_hour: number | null;
  issued_at: Date;
  supplement_ids: string[];
}

/** Aviso expirado (desconhecido ou de outro dia local): o Atalho mostra "este aviso já passou". */
export const PROMPT_EXPIRED = "Este aviso já expirou.";

export function answerPrompt(db: Db, ctx: Ctx, input: unknown): Promise<AnswerPromptResult> {
  return runWrite<typeof answerPromptInput, AnswerPromptResult>(
    db,
    ctx,
    {
      action: "answer_prompt",
      entity: "reminder_prompt",
      schema: answerPromptInput,
      entityIdOf: (i) => i.prompt_id,
      async run(tx, i) {
        const p = (
          await tx.query<AvisoLinha>(
            `select prompt_id, day::text as day, block, source, answer, answered_at, issued_hour,
                    issued_at, supplement_ids::text[] as supplement_ids
               from sistema.reminder_prompt where prompt_id = $1 for update`,
            [i.prompt_id],
          )
        ).rows[0];
        if (!p || p.day !== i.local_day) throw new DomainError("NOT_FOUND", PROMPT_EXPIRED);

        // O instante vem do servidor; o do cliente só serve se não for do futuro.
        const agoraMs = agora(ctx).getTime();
        const dado = i.answered_at ? Date.parse(i.answered_at) : NaN;
        const respondidoEm = new Date(Number.isNaN(dado) ? agoraMs : Math.min(dado, agoraMs));

        const alvos = await tx.query<Alvo>(
          `select s.id as supplement_id, s.name, $2::date::text as day, $3::text as block
             from factos.supplement s where s.id = any($1::uuid[]) order by s.name`,
          [p.supplement_ids, p.day, p.block],
        );
        const { recorded, items } = await aplicarTomas(tx, alvos.rows, i.answer, respondidoEm);
        await tx.query(
          `update sistema.reminder_prompt set answer = $2, answered_at = $3
            where prompt_id = $1 and (answer is null or (answer <> 'taken' and $2::text = 'taken'))`,
          [p.prompt_id, i.answer, respondidoEm],
        );

        const base = { recorded, replayed: recorded === 0 };
        const campos = ["answer", "answered_at", ...CAMPOS_TOMA];
        if (i.answer === "taken") {
          return {
            result: {
              message: `Registado: ${TOMADO[p.block] ?? "toma registada"}.`,
              next_reminder_at: null,
              ...base,
            },
            entityId: p.prompt_id,
            fields: campos,
          };
        }
        if (items.every((x) => x.status === "taken")) {
          return {
            result: {
              message: "Já estava registado como tomado.",
              next_reminder_at: null,
              ...base,
            },
            entityId: p.prompt_id,
            fields: campos,
          };
        }
        if (p.source === "manual") {
          return {
            result: { message: "Fica para mais tarde.", next_reminder_at: null, ...base },
            entityId: p.prompt_id,
            fields: campos,
          };
        }
        const atraso = (
          await tx.query<{ m: number }>(
            `select min(v.reminder_delay_min)::int as m from factos.supplement_version v
              where v.supplement_id = any($1::uuid[])
                and v.valid_from <= $2::date and (v.valid_to is null or $2::date < v.valid_to)`,
            [p.supplement_ids, p.day],
          )
        ).rows[0]?.m;
        // Um repetido "não tomei" mantém a hora da primeira resposta (resposta idempotente).
        const referencia =
          recorded === 0 && p.answer === "not_taken" && p.answered_at
            ? p.answered_at
            : respondidoEm;
        if (atraso === undefined || atraso === null) {
          return {
            result: { message: "Fica para mais tarde.", next_reminder_at: null, ...base },
            entityId: p.prompt_id,
            fields: campos,
          };
        }
        const proxima = new Date(referencia.getTime() + atraso * 60_000);
        // O Atalho corre de hora a hora, por isso o lembrete chega na primeira hora certa depois do atraso.
        const hora = Math.ceil(((p.issued_hour ?? 0) * 60 + atraso) / 60);
        return {
          result: {
            message:
              hora < 24
                ? `Fica para mais tarde. Volto a lembrar às ${hora}h.`
                : "Fica para mais tarde. Hoje já não volto a lembrar.",
            next_reminder_at: proxima.toISOString(),
            ...base,
          },
          entityId: p.prompt_id,
          fields: campos,
        };
      },
    },
    input,
  );
}

// --- Fechar o dia (05:00): "sem resposta" ----------------------------------------------------------

export function closeDayIntakes(db: Db, ctx: Ctx, day: string): Promise<number> {
  return runWrite(
    db,
    ctx,
    {
      action: "close_day_intakes",
      entity: "intake",
      schema: z.strictObject({ day: z.iso.date() }),
      async run(tx, i) {
        const r = await tx.query(
          `insert into factos.intake (supplement_id, day, block, status)
           select s.id, $1::date, v.block, 'no_answer'
             from factos.supplement s
             join factos.supplement_version v on v.supplement_id = s.id
              and v.valid_from <= $1::date and (v.valid_to is null or $1::date < v.valid_to)
            where s.stopped_on is null or $1::date < s.stopped_on
           on conflict (supplement_id, day, block) do nothing`,
          [i.day],
        );
        return {
          result: r.rowCount ?? 0,
          entityId: null,
          fields: ["supplement_id", "day", "block", "status"],
        };
      },
    },
    { day },
  );
}

// --- Heartbeat e avisos emitidos --------------------------------------------------------------------

/** Último pedido dos Atalhos (alimenta o get_status). O instante é o do servidor. */
export function touchHeartbeat(db: Db, ctx: Ctx, at: Date): Promise<void> {
  return runWrite(
    db,
    ctx,
    {
      action: "touch_heartbeat",
      entity: "client_heartbeat",
      schema: z.strictObject({ at: z.date() }),
      async run(tx, i) {
        await tx.query(
          `insert into sistema.client_heartbeat (client, last_seen_at) values ('shortcuts', $1)
           on conflict (client) do update set last_seen_at = excluded.last_seen_at`,
          [i.at],
        );
        return { result: undefined, entityId: "shortcuts", fields: ["client", "last_seen_at"] };
      },
    },
    { at },
  );
}

const promptIssued = z.strictObject({
  prompt_id: z.string().min(1).max(100),
  day: z.iso.date(),
  block: z.string().min(1).max(30),
  supplement_ids: z.array(z.uuid()).min(1),
  source: z.enum(["auto", "manual"]),
  issued_at: z.iso.datetime(),
  issued_hour: z.number().int().min(0).max(23),
});
export type PromptIssued = z.input<typeof promptIssued>;

/**
 * Guarda os avisos emitidos. Auto: idempotente (o mesmo `prompt_id` não se grava de novo). Manual:
 * o mesmo `prompt_id` reabre-se com os pendentes de agora e sem resposta (só serve para o
 * POST /v1/intake o resolver; nunca conta para os atrasos).
 */
export function recordPromptIssued(db: Db, ctx: Ctx, prompts: PromptIssued[]): Promise<void> {
  if (prompts.length === 0) return Promise.resolve();
  return runWrite(
    db,
    ctx,
    {
      action: "record_prompt_issued",
      entity: "reminder_prompt",
      schema: z.array(promptIssued).min(1).max(40),
      async run(tx, lista) {
        for (const p of lista) {
          await tx.query(
            `insert into sistema.reminder_prompt
               (prompt_id, day, block, supplement_ids, issued_at, source, issued_hour)
             values ($1, $2, $3, $4::uuid[], $5, $6, $7)
             on conflict (prompt_id) do update
               set supplement_ids = excluded.supplement_ids, issued_at = excluded.issued_at,
                   issued_hour = excluded.issued_hour, answer = null, answered_at = null
             where sistema.reminder_prompt.source = 'manual' and excluded.source = 'manual'`,
            [p.prompt_id, p.day, p.block, p.supplement_ids, p.issued_at, p.source, p.issued_hour],
          );
        }
        return {
          result: undefined,
          entityId: null,
          fields: [
            "prompt_id",
            "day",
            "block",
            "supplement_ids",
            "source",
            "issued_at",
            "issued_hour",
          ],
        };
      },
    },
    prompts,
  );
}

// --- GET /v1/due ---------------------------------------------------------------------------------------

export interface ServeDueInput {
  source: "auto" | "manual";
  /** Dia e minutos locais (Lisboa, ou o desvio do dispositivo; ver localClock). */
  localDay: string;
  localMinutes: number;
}

export interface ServeDueResult {
  due: boolean;
  prompts: Array<Pick<DueGroup, "prompt_id" | "block" | "message" | "items">>;
}

/** Calcula o que há para tomar, regista os avisos emitidos e o último pedido dos Atalhos. */
export async function serveDue(db: Db, ctx: Ctx, input: ServeDueInput): Promise<ServeDueResult> {
  const now = agora(ctx);
  const estado = await loadDueState(db, input.localDay);
  const grupos = computeDue({
    now,
    localDate: input.localDay,
    localMinutes: input.localMinutes,
    source: input.source,
    ...estado,
  });
  await touchHeartbeat(db, ctx, now);
  await recordPromptIssued(
    db,
    ctx,
    grupos.map((g) => ({
      prompt_id: g.prompt_id,
      day: input.localDay,
      block: g.block,
      supplement_ids: g.items.map((x) => x.supplement_id),
      source: input.source,
      issued_at: now.toISOString(),
      issued_hour: Math.floor(input.localMinutes / 60),
    })),
  );
  return {
    due: grupos.length > 0,
    prompts: grupos.map(({ prompt_id, block, message, items }) => ({
      prompt_id,
      block,
      message,
      items,
    })),
  };
}
