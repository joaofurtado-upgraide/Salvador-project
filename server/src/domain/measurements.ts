import { z } from "zod";
import type { Db, Queryable } from "../db/db.js";
import { runWrite } from "./audit.js";
import { fitToBudget } from "./budget.js";
import { DomainError } from "./errors.js";
import { addDays, lisbonDay } from "./time.js";
import { agora, type Ctx } from "./types.js";

const inteiro = (min: number, max: number) => z.number().min(min).max(max);

export const MEASUREMENT_TYPES = [
  "blood_pressure",
  "weight",
  "glucose",
  "body_temperature",
  "heart_rate",
] as const;

// --- Tensão arterial: intervalos em mmHg, conversão explícita a partir de cmHg -----------------

const BP_UNITS = ["mmHg", "cmHg"] as const;
type BpUnit = (typeof BP_UNITS)[number];
/** 1 cmHg = 10 mmHg ("14/8" diz-se em cmHg e significa 140/80 mmHg). */
const MMHG_POR_CMHG = 10;
const SISTOLICA = { min: 60, max: 260 };
const DIASTOLICA = { min: 30, max: 160 };
const PULSO = { min: 25, max: 250 };

const paraMmhg = (v: number, unit: BpUnit): number =>
  unit === "cmHg" ? Math.round(v * MMHG_POR_CMHG * 1e6) / 1e6 : v;

const pulso = () =>
  inteiro(PULSO.min, PULSO.max)
    .optional()
    .describe("Pulso em batimentos por minuto (bpm). Opcional.");

const DESC_UNIT =
  'Unidade da tensão: "mmHg" (omissão) ou "cmHg". Se o utilizador disser "14/8", usar "cmHg" ' +
  "e passar 14 e 8: o servidor converte para 140/80 mmHg e guarda o que foi dito.";
const DESC_SIST = (u: BpUnit) =>
  `Pressão sistólica (a alta), na unidade indicada em unit (${u}).` +
  (u === "cmHg" ? ' Ex.: 14 em "14/8".' : " Ex.: 140.");
const DESC_DIAST = (u: BpUnit) =>
  `Pressão diastólica (a baixa), na unidade indicada em unit (${u}).` +
  (u === "cmHg" ? ' Ex.: 8 em "14/8".' : " Ex.: 80.");

/**
 * Validação da tensão. Os valores chegam na unidade dita (`unit`); os intervalos e a ordem
 * aplicam-se depois de convertidos para mmHg.
 */
const bloodPressure = z
  .strictObject({
    unit: z.enum(BP_UNITS).optional().describe(DESC_UNIT),
    systolic_mmhg: z.number().describe(DESC_SIST("mmHg")),
    diastolic_mmhg: z.number().describe(DESC_DIAST("mmHg")),
    pulse_bpm: pulso(),
  })
  .superRefine((v, ctx) => {
    const u = v.unit ?? "mmHg";
    const sis = paraMmhg(v.systolic_mmhg, u);
    const dia = paraMmhg(v.diastolic_mmhg, u);
    if (dia >= sis) {
      ctx.addIssue({
        code: "custom",
        path: ["diastolic_mmhg"],
        message:
          dia > sis
            ? "A diastólica não pode ser maior do que a sistólica."
            : "A sistólica tem de ser maior do que a diastólica.",
      });
      return;
    }
    const fora = (valor: number, r: { min: number; max: number }) => valor < r.min || valor > r.max;
    if (fora(sis, SISTOLICA)) {
      ctx.addIssue({
        code: "custom",
        path: ["systolic_mmhg"],
        message: `A sistólica tem de estar entre ${SISTOLICA.min} e ${SISTOLICA.max} mmHg (depois de convertida).`,
      });
    }
    if (fora(dia, DIASTOLICA)) {
      ctx.addIssue({
        code: "custom",
        path: ["diastolic_mmhg"],
        message: `A diastólica tem de estar entre ${DIASTOLICA.min} e ${DIASTOLICA.max} mmHg (depois de convertida).`,
      });
    }
  });

/** Só para anunciar: um ramo por unidade, com os intervalos já na unidade dita. */
const bloodPressureAdvertised = z.union([
  z.strictObject({
    unit: z.literal("mmHg").optional().describe(DESC_UNIT),
    systolic_mmhg: inteiro(SISTOLICA.min, SISTOLICA.max).describe(DESC_SIST("mmHg")),
    diastolic_mmhg: inteiro(DIASTOLICA.min, DIASTOLICA.max).describe(DESC_DIAST("mmHg")),
    pulse_bpm: pulso(),
  }),
  z.strictObject({
    unit: z.literal("cmHg").describe(DESC_UNIT),
    systolic_mmhg: inteiro(SISTOLICA.min / MMHG_POR_CMHG, SISTOLICA.max / MMHG_POR_CMHG).describe(
      DESC_SIST("cmHg"),
    ),
    diastolic_mmhg: inteiro(
      DIASTOLICA.min / MMHG_POR_CMHG,
      DIASTOLICA.max / MMHG_POR_CMHG,
    ).describe(DESC_DIAST("cmHg")),
    pulse_bpm: pulso(),
  }),
]);

type BloodPressureInput = z.output<typeof bloodPressure>;

/** Valores a gravar (sempre em mmHg) e o que foi dito, quando houve conversão. */
function normalizarTensao(v: BloodPressureInput): {
  values: Record<string, number>;
  original: Record<string, unknown> | null;
} {
  const unit = v.unit ?? "mmHg";
  const values: Record<string, number> = {
    systolic_mmhg: paraMmhg(v.systolic_mmhg, unit),
    diastolic_mmhg: paraMmhg(v.diastolic_mmhg, unit),
    ...(v.pulse_bpm !== undefined ? { pulse_bpm: v.pulse_bpm } : {}),
  };
  const original =
    unit === "mmHg" ? null : { unit, systolic: v.systolic_mmhg, diastolic: v.diastolic_mmhg };
  return { values, original };
}

const DESC_TYPE =
  "Tipo de medição: blood_pressure (tensão arterial), weight (peso), glucose (glicemia), " +
  "body_temperature (temperatura corporal) ou heart_rate (frequência cardíaca).";
const DESC_MEASURED_AT =
  "Quando a medição foi feita, ISO 8601 com fuso (ex.: 2026-12-14T09:12:00+00:00). " +
  "Omissão: agora. Não pode estar no futuro.";
const DESC_NOTE = "Nota livre do utilizador sobre a medição (até 500 caracteres). Opcional.";

const base = {
  measured_at: z.iso.datetime({ offset: true }).optional().describe(DESC_MEASURED_AT),
  note: z.string().trim().min(1).max(500).optional().describe(DESC_NOTE),
  origin: z.enum(["voz", "atalho", "setup"]).default("voz"),
};

const valoresPorTipo = {
  blood_pressure: bloodPressure,
  weight: z.strictObject({ kg: inteiro(20, 400).describe("Peso em quilogramas (kg).") }),
  glucose: z.strictObject({ mg_dl: inteiro(20, 600).describe("Glicemia em mg/dL.") }),
  body_temperature: z.strictObject({
    celsius: inteiro(30, 45).describe("Temperatura corporal em graus Celsius (°C)."),
  }),
  heart_rate: z.strictObject({
    bpm: inteiro(25, 250).describe("Frequência cardíaca em batimentos por minuto (bpm)."),
  }),
} as const;

export const recordMeasurementInput = z.discriminatedUnion("type", [
  z.strictObject({
    type: z.literal("blood_pressure"),
    values: valoresPorTipo.blood_pressure,
    ...base,
  }),
  z.strictObject({ type: z.literal("weight"), values: valoresPorTipo.weight, ...base }),
  z.strictObject({ type: z.literal("glucose"), values: valoresPorTipo.glucose, ...base }),
  z.strictObject({
    type: z.literal("body_temperature"),
    values: valoresPorTipo.body_temperature,
    ...base,
  }),
  z.strictObject({ type: z.literal("heart_rate"), values: valoresPorTipo.heart_rate, ...base }),
]);

/**
 * Forma com raiz `object` só para anunciar a ferramenta aos clientes (a união discriminada gera
 * `oneOf` na raiz). Vem das mesmas constantes e descrições da validação, por isso não pode
 * divergir dela. A ligação tipo-valores e a ordem sistólica > diastólica continuam a ser
 * validadas por `recordMeasurementInput`. `origin` não é anunciado: o canal define-o.
 */
export const recordMeasurementAdvertisedInput = z.strictObject({
  type: z.enum(MEASUREMENT_TYPES).describe(DESC_TYPE),
  values: z
    .union([
      bloodPressureAdvertised,
      valoresPorTipo.weight,
      valoresPorTipo.glucose,
      valoresPorTipo.body_temperature,
      valoresPorTipo.heart_rate,
    ])
    .describe(
      "Valores medidos, conforme o tipo. blood_pressure: systolic_mmhg, diastolic_mmhg, pulse_bpm (opcional) e unit; " +
        "weight: kg; glucose: mg_dl; body_temperature: celsius; heart_rate: bpm.",
    ),
  measured_at: base.measured_at,
  note: base.note,
});

export type RecordMeasurementInput = z.input<typeof recordMeasurementInput>;

export interface Measurement {
  id: string;
  created_at: Date;
  type: (typeof MEASUREMENT_TYPES)[number];
  values: Record<string, number>;
  measured_at: Date;
  note: string | null;
  origin: "voz" | "atalho" | "setup";
  superseded_by: string | null;
  /** O que foi dito antes de qualquer conversão; nulo quando não houve conversão. */
  original: Record<string, unknown> | null;
}

const fmtData = new Intl.DateTimeFormat("pt-PT", {
  timeZone: "Europe/Lisbon",
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

const NOME_PT: Record<(typeof MEASUREMENT_TYPES)[number], { nome: string; registada: string }> = {
  blood_pressure: { nome: "Tensão", registada: "registada" },
  weight: { nome: "Peso", registada: "registado" },
  glucose: { nome: "Glicemia", registada: "registada" },
  body_temperature: { nome: "Temperatura corporal", registada: "registada" },
  heart_rate: { nome: "Frequência cardíaca", registada: "registada" },
};

/** Frase pronta a ler em voz alta, com a hora em Lisboa e a origem. */
export function measurementConfirmationPt(
  m: Pick<Measurement, "type" | "values" | "measured_at" | "origin"> &
    Partial<Pick<Measurement, "original">>,
): string {
  const v = m.values;
  /** Vírgula decimal (PT-PT), para a frase ser lida em voz alta. */
  const n = (x: number | string | undefined): string => String(x).replace(".", ",");
  let valor: string;
  switch (m.type) {
    case "blood_pressure": {
      valor = `${n(v["systolic_mmhg"])}/${n(v["diastolic_mmhg"])} mmHg`;
      const o = m.original;
      if (o && o["unit"] === "cmHg") {
        valor += ` (dito: ${n(o["systolic"] as number)}/${n(o["diastolic"] as number)} cmHg)`;
      }
      if (v["pulse_bpm"] !== undefined) valor += `, pulso ${n(v["pulse_bpm"])}`;
      break;
    }
    case "weight":
      valor = `${n(v["kg"])} kg`;
      break;
    case "glucose":
      valor = `${n(v["mg_dl"])} mg/dL`;
      break;
    case "body_temperature":
      valor = `${n(v["celsius"])} °C`;
      break;
    case "heart_rate":
      valor = `${n(v["bpm"])} bpm`;
      break;
  }
  const p = Object.fromEntries(
    fmtData.formatToParts(new Date(m.measured_at)).map((x) => [x.type, x.value]),
  );
  const quando = `${p["day"]}/${p["month"]}/${p["year"]} às ${p["hour"]}:${p["minute"]}`;
  const t = NOME_PT[m.type];
  return `${t.nome} ${valor}, ${t.registada} a ${quando} (origem: ${m.origin}).`;
}

const JANELA_DUPLICADO_SEGUNDOS = 600;
/** Tolerância para relógios ligeiramente adiantados (por exemplo, o do telemóvel). */
const TOLERANCIA_FUTURO_MS = 5 * 60 * 1000;

export function recordMeasurement(
  db: Db,
  ctx: Ctx,
  input: RecordMeasurementInput | unknown,
): Promise<Measurement> {
  return runWrite(
    db,
    ctx,
    {
      action: "record_measurement",
      entity: "measurement",
      schema: recordMeasurementInput,
      async run(tx, i) {
        const measuredAt = i.measured_at ? new Date(i.measured_at) : agora(ctx);
        if (measuredAt.getTime() > agora(ctx).getTime() + TOLERANCIA_FUTURO_MS) {
          throw new DomainError(
            "VALIDATION",
            "A hora da medição está no futuro. Confirma a data e a hora.",
          );
        }
        const { values, original } =
          i.type === "blood_pressure"
            ? normalizarTensao(i.values)
            : { values: i.values as Record<string, number>, original: null };
        const dup = await tx.query(
          `select 1 from factos.measurement
            where type = $1 and values = $2::jsonb and superseded_by is null
              and abs(extract(epoch from (measured_at - $3::timestamptz))) < $4
            limit 1`,
          [i.type, JSON.stringify(values), measuredAt, JANELA_DUPLICADO_SEGUNDOS],
        );
        if (dup.rowCount) {
          throw new DomainError(
            "DUPLICATE",
            "Já existe uma medição igual registada há menos de 10 minutos. Não gravei outra.",
          );
        }
        const r = await tx.query<Measurement>(
          `insert into factos.measurement (type, values, measured_at, note, origin, original)
           values ($1, $2::jsonb, $3, $4, $5, $6::jsonb) returning *`,
          [
            i.type,
            JSON.stringify(values),
            measuredAt,
            i.note ?? null,
            i.origin,
            original ? JSON.stringify(original) : null,
          ],
        );
        const linha = r.rows[0] as Measurement;
        return {
          result: linha,
          entityId: linha.id,
          fields: [
            "type",
            "values",
            "measured_at",
            "origin",
            ...(i.note ? ["note"] : []),
            ...(original ? ["original"] : []),
          ],
        };
      },
    },
    input,
  );
}

// --- Leitura ---------------------------------------------------------------------------------

export const MAX_MEASUREMENT_ROWS = 300;
const DIAS_OMISSAO = 30;

export const getMeasurementsInput = z.strictObject({
  type: z.enum(MEASUREMENT_TYPES).describe("Tipo de medição."),
  from: z.iso.date().optional().describe("Primeiro dia, YYYY-MM-DD. Omissão: 29 dias antes de to."),
  to: z.iso.date().optional().describe("Último dia, YYYY-MM-DD. Omissão: hoje (Europe/Lisbon)."),
});

export interface MeasurementRow {
  id: string;
  measured_at: string;
  values: Record<string, number>;
  origin: "voz" | "atalho" | "setup";
  note: string | null;
}

export interface MeasurementsResult {
  type: (typeof MEASUREMENT_TYPES)[number];
  from: string;
  to: string;
  /** Nº de medições (não substituídas) no período, mesmo que `measurements` esteja cortado. */
  count: number;
  measurements: MeasurementRow[];
  /** Média por campo numérico de `values`, calculada no Postgres. */
  period_avg: Record<string, number>;
  truncated: boolean;
}

/**
 * Medições não substituídas do período (dias de Europe/Lisbon), por ordem cronológica.
 * `opcoes.maxRows` (só o dossiê, nunca as ferramentas MCP): limite próprio de linhas e sem o
 * orçamento de tamanho da resposta (QR7); `truncated` diz se ainda assim houve corte.
 */
export async function getMeasurements(
  db: Queryable,
  input: z.output<typeof getMeasurementsInput>,
  now: Date,
  opcoes?: { maxRows: number },
): Promise<MeasurementsResult> {
  const to = input.to ?? lisbonDay(now);
  const from = input.from ?? addDays(to, -(DIAS_OMISSAO - 1));
  if (from > to) {
    throw new DomainError("VALIDATION", "Dados inválidos. from: tem de ser anterior ou igual a to");
  }
  const filtro = (a: string) => `${a}type = $1 and ${a}superseded_by is null
                  and (${a}measured_at at time zone 'Europe/Lisbon')::date between $2 and $3`;
  const limite = opcoes?.maxRows ?? MAX_MEASUREMENT_ROWS;
  const params = [input.type, from, to];
  const [linhas, medias, total] = await Promise.all([
    db.query<{
      id: string;
      measured_at: Date;
      values: Record<string, number>;
      origin: MeasurementRow["origin"];
      note: string | null;
    }>(
      `select id, measured_at, values, origin, note from (
         select * from factos.measurement where ${filtro("")}
          order by measured_at desc limit ${limite}) ultimas
        order by measured_at`,
      params,
    ),
    db.query<{ campo: string; media: number }>(
      `select e.key as campo, round(avg((e.value #>> '{}')::numeric), 1) as media
         from factos.measurement m, jsonb_each(m.values) e
        where ${filtro("m.")}
          and jsonb_typeof(e.value) = 'number'
        group by e.key order by e.key`,
      params,
    ),
    db.query<{ n: number }>(
      `select count(*)::int as n from factos.measurement where ${filtro("")}`,
      params,
    ),
  ]);
  const count = total.rows[0]?.n ?? 0;
  const todas = linhas.rows
    .map((l) => ({
      id: l.id,
      measured_at: new Date(l.measured_at).toISOString(),
      values: l.values,
      origin: l.origin,
      note: l.note,
    }))
    .reverse(); // da mais recente para a mais antiga: ao cortar perdem-se as mais antigas
  const periodAvg = Object.fromEntries(medias.rows.map((m) => [m.campo, m.media]));
  // QR7: além do limite de linhas, corta pelo tamanho serializado (notas até 500 caracteres).
  const { kept, cut } = opcoes
    ? { kept: todas, cut: false }
    : fitToBudget(todas, (ms) => ({
        type: input.type,
        from,
        to,
        count,
        measurements: ms,
        period_avg: periodAvg,
        truncated: true,
      }));
  return {
    type: input.type,
    from,
    to,
    count,
    measurements: kept.reverse(),
    period_avg: periodAvg,
    truncated: cut || count > limite,
  };
}
