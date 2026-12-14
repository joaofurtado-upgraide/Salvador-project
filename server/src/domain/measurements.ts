import { z } from "zod";
import type { Db } from "../db/db.js";
import { runWrite } from "./audit.js";
import { DomainError } from "./errors.js";
import { agora, type Ctx } from "./types.js";

const inteiro = (min: number, max: number) => z.number().min(min).max(max);

export const MEASUREMENT_TYPES = [
  "blood_pressure",
  "weight",
  "glucose",
  "body_temperature",
  "heart_rate",
] as const;

const bloodPressure = z
  .strictObject({
    systolic_mmhg: inteiro(60, 260),
    diastolic_mmhg: inteiro(30, 160),
    pulse_bpm: inteiro(25, 250).optional(),
  })
  .refine((v) => v.systolic_mmhg > v.diastolic_mmhg, {
    message: "a sistólica tem de ser maior do que a diastólica",
    path: ["systolic_mmhg"],
  });

const base = {
  measured_at: z.iso.datetime({ offset: true }).optional(),
  note: z.string().trim().min(1).max(500).optional(),
  origin: z.enum(["voz", "atalho", "setup"]).default("voz"),
};

const valoresPorTipo = {
  blood_pressure: bloodPressure,
  weight: z.strictObject({ kg: inteiro(20, 400) }),
  glucose: z.strictObject({ mg_dl: inteiro(20, 600) }),
  body_temperature: z.strictObject({ celsius: inteiro(30, 45) }),
  heart_rate: z.strictObject({ bpm: inteiro(25, 250) }),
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
 * `oneOf` na raiz). Vem das mesmas peças da validação, por isso não pode divergir dela.
 * A ligação tipo-valores continua a ser validada por `recordMeasurementInput`.
 * `origin` não é anunciado: o canal define-o.
 */
export const recordMeasurementAdvertisedInput = z.strictObject({
  type: z.enum(MEASUREMENT_TYPES),
  values: z.union([
    valoresPorTipo.blood_pressure,
    valoresPorTipo.weight,
    valoresPorTipo.glucose,
    valoresPorTipo.body_temperature,
    valoresPorTipo.heart_rate,
  ]),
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
        const dup = await tx.query(
          `select 1 from factos.measurement
            where type = $1 and values = $2::jsonb and superseded_by is null
              and abs(extract(epoch from (measured_at - $3::timestamptz))) < $4
            limit 1`,
          [i.type, JSON.stringify(i.values), measuredAt, JANELA_DUPLICADO_SEGUNDOS],
        );
        if (dup.rowCount) {
          throw new DomainError(
            "DUPLICATE",
            "Já existe uma medição igual registada há menos de 10 minutos. Não gravei outra.",
          );
        }
        const r = await tx.query<Measurement>(
          `insert into factos.measurement (type, values, measured_at, note, origin)
           values ($1, $2::jsonb, $3, $4, $5) returning *`,
          [i.type, JSON.stringify(i.values), measuredAt, i.note ?? null, i.origin],
        );
        const linha = r.rows[0] as Measurement;
        return {
          result: linha,
          entityId: linha.id,
          fields: ["type", "values", "measured_at", "origin", ...(i.note ? ["note"] : [])],
        };
      },
    },
    input,
  );
}
