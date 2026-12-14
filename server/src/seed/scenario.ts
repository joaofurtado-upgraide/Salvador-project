// Cenário fictício: perfil, médicos, medicação, suplementos e tomas, medições e notas.

import { addDays, dayOfWeek, instantMs, isoUtc, lisbonOffsetMinutes } from "./dates.js";
import type { Rng } from "./rng.js";

export interface SeedDoctor {
  key: string;
  name: string;
  specialty: string;
  language: string;
}

export interface SeedProfile {
  birth_date: string;
  sex: string;
  height_cm: number;
  weight_kg: number;
  history: string;
  goals: string;
}

export interface SeedMedication {
  name: string;
  dose: string;
  schedule: string;
  started_on: string;
}

export type Block = "manha" | "almoco" | "jantar" | "noite";

export interface SeedSupplementVersion {
  valid_from: string;
  valid_to: string | null;
  dose: string;
  form: string;
  block: Block;
  with_food: boolean;
}

export interface SeedSupplementChange {
  change_type: "start" | "dose" | "time";
  field: string | null;
  before: Record<string, string> | null;
  after: Record<string, string>;
  effective_date: string;
}

export interface SeedSupplement {
  key: string;
  name: string;
  reason: string;
  started_on: string;
  versions: SeedSupplementVersion[];
  changes: SeedSupplementChange[];
}

export interface SeedIntake {
  supplement_key: string;
  day: string;
  block: Block;
  status: "taken" | "not_taken" | "no_answer";
  answered_at: string | null;
}

export interface SeedMeasurement {
  type: "blood_pressure" | "weight";
  values: Record<string, number>;
  measured_at: string;
  origin: "voz" | "atalho";
}

export interface SeedNote {
  text: string;
  topic: string;
  doctor_key: string | null;
}

const MINUTOS_BLOCO: Record<Block, number> = { manha: 540, almoco: 780, jantar: 1200, noite: 1350 };

export function buildDoctors(): SeedDoctor[] {
  return [
    { key: "cardio", name: "Dr. Exemplo Cardio", specialty: "cardiologia", language: "en" },
    { key: "geral", name: "Dra. Exemplo Geral", specialty: "medicina geral", language: "pt" },
  ];
}

export function buildProfile(anchor: string): SeedProfile {
  return {
    birth_date: `${Number(anchor.slice(0, 4)) - 60}-04-17`,
    sex: "masculino",
    height_cm: 178,
    weight_kg: 82,
    history: "Hipertensão ligeira controlada com medicação. Sem alergias conhecidas.",
    goals: "Manter a tensão arterial controlada, dormir bem e acompanhar a recuperação.",
  };
}

export function buildMedication(anchor: string): SeedMedication[] {
  return [
    {
      name: "Ramipril",
      dose: "5 mg",
      schedule: "um comprimido por dia, de manhã",
      started_on: addDays(anchor, -700),
    },
  ];
}

interface BaseSup {
  key: string;
  name: string;
  reason: string;
  dose: string;
  form: string;
  block: Block;
  with_food: boolean;
}

const BASE: BaseSup[] = [
  {
    key: "vitd3",
    name: "Vitamina D3",
    reason: "Vitamina D baixa nas análises",
    dose: "2000 UI",
    form: "cápsula",
    block: "manha",
    with_food: true,
  },
  {
    key: "omega3",
    name: "Ómega-3",
    reason: "Saúde cardiovascular",
    dose: "1000 mg",
    form: "cápsula",
    block: "almoco",
    with_food: true,
  },
  {
    key: "magnesio",
    name: "Magnésio (bisglicinato)",
    reason: "Sono e recuperação muscular",
    dose: "300 mg",
    form: "comprimido",
    block: "noite",
    with_food: false,
  },
  {
    key: "coq10",
    name: "Coenzima Q10",
    reason: "Apoio cardiovascular",
    dose: "100 mg",
    form: "cápsula",
    block: "manha",
    with_food: true,
  },
  {
    key: "b12",
    name: "Vitamina B12",
    reason: "Energia e função neurológica",
    dose: "500 mcg",
    form: "comprimido",
    block: "manha",
    with_food: false,
  },
  {
    key: "zinco",
    name: "Zinco",
    reason: "Sistema imunitário",
    dose: "15 mg",
    form: "comprimido",
    block: "jantar",
    with_food: true,
  },
  {
    key: "k2",
    name: "Vitamina K2",
    reason: "Complemento da vitamina D",
    dose: "100 mcg",
    form: "cápsula",
    block: "almoco",
    with_food: true,
  },
  {
    key: "probiotico",
    name: "Probiótico",
    reason: "Saúde intestinal",
    dose: "1 cápsula",
    form: "cápsula",
    block: "manha",
    with_food: false,
  },
];

export function buildSupplements(rng: Rng, anchor: string): SeedSupplement[] {
  const r = rng.fork("suplementos");
  return BASE.map((b) => {
    const started_on =
      b.key === "probiotico" ? addDays(anchor, -30) : addDays(anchor, -r.int(100, 500));
    const inicio: SeedSupplementChange = {
      change_type: "start",
      field: null,
      before: null,
      after: { dose: b.dose, block: b.block },
      effective_date: started_on,
    };
    const v = (
      valid_from: string,
      valid_to: string | null,
      over: Partial<SeedSupplementVersion> = {},
    ) => ({
      valid_from,
      valid_to,
      dose: b.dose,
      form: b.form,
      block: b.block,
      with_food: b.with_food,
      ...over,
    });
    if (b.key === "magnesio") {
      // Mudança do guião: noite -> almoço, a coincidir com a queda da HRV.
      const ef = addDays(anchor, -3);
      return {
        key: b.key,
        name: b.name,
        reason: b.reason,
        started_on,
        versions: [v(started_on, ef), v(ef, null, { block: "almoco", with_food: true })],
        changes: [
          inicio,
          {
            change_type: "time",
            field: "block",
            before: { block: "noite" },
            after: { block: "almoco" },
            effective_date: ef,
          },
        ],
      };
    }
    if (b.key === "vitd3") {
      const ef = addDays(anchor, -45);
      return {
        key: b.key,
        name: b.name,
        reason: b.reason,
        started_on,
        versions: [v(started_on, ef, { dose: "1000 UI" }), v(ef, null)],
        changes: [
          { ...inicio, after: { dose: "1000 UI", block: b.block } },
          {
            change_type: "dose",
            field: "dose",
            before: { dose: "1000 UI" },
            after: { dose: "2000 UI" },
            effective_date: ef,
          },
        ],
      };
    }
    return {
      key: b.key,
      name: b.name,
      reason: b.reason,
      started_on,
      versions: [v(started_on, null)],
      changes: [inicio],
    };
  });
}

function versaoDoDia(s: SeedSupplement, day: string): SeedSupplementVersion | undefined {
  return s.versions.find((x) => x.valid_from <= day && (x.valid_to === null || day < x.valid_to));
}

export function buildIntakes(
  rng: Rng,
  supplements: SeedSupplement[],
  days: string[],
): SeedIntake[] {
  const r = rng.fork("tomas");
  const hoje = days[days.length - 1];
  const out: SeedIntake[] = [];
  for (const day of days) {
    const tz = lisbonOffsetMinutes(day);
    for (const s of supplements) {
      const u = r.next();
      const atraso = r.int(0, 40);
      const v = versaoDoDia(s, day);
      if (!v) continue;
      // O dia de hoje ainda não tem as tomas da tarde e da noite.
      if (day === hoje && (v.block === "jantar" || v.block === "noite")) continue;
      const status = u < 0.9 ? "taken" : u < 0.95 ? "not_taken" : "no_answer";
      const base = MINUTOS_BLOCO[v.block];
      out.push({
        supplement_key: s.key,
        day,
        block: v.block,
        status,
        answered_at:
          status === "no_answer"
            ? null
            : isoUtc(instantMs(day, base + (status === "taken" ? atraso : 60 + atraso), tz)),
      });
    }
  }
  return out;
}

export function buildMeasurements(rng: Rng, days: string[]): SeedMeasurement[] {
  const r = rng.fork("medicoes");
  const out: SeedMeasurement[] = [];
  days.forEach((day, k) => {
    const dow = dayOfWeek(day);
    const tz = lisbonOffsetMinutes(day);
    if (dow === 1 || dow === 4) {
      const sis = Math.round(129 + 6 * r.normal() + k * 0.02);
      const dia = Math.round(81 + 3.5 * r.normal());
      out.push({
        type: "blood_pressure",
        values: {
          systolic_mmhg: sis,
          diastolic_mmhg: Math.min(dia, sis - 25),
          pulse_bpm: Math.round(62 + 4 * r.normal()),
        },
        measured_at: isoUtc(instantMs(day, 8 * 60 + 10 + r.int(0, 25), tz)),
        origin: "voz",
      });
    }
    if (dow === 0) {
      out.push({
        type: "weight",
        values: { kg: Math.round((82.6 - k * 0.015 + 0.3 * r.normal()) * 10) / 10 },
        measured_at: isoUtc(instantMs(day, 9 * 60 + r.int(0, 20), tz)),
        origin: "atalho",
      });
    }
  });
  return out;
}

export function buildNotes(anchor: string): (SeedNote & { day: string })[] {
  return [
    {
      day: addDays(anchor, -50),
      topic: "Consulta de medicina geral",
      doctor_key: "geral",
      text: "A médica disse que a tensão está um pouco alta de manhã e pediu para a medir duas vezes por semana, sempre sentado e depois de descansar cinco minutos.",
    },
    {
      day: addDays(anchor, -2),
      topic: "Sono e magnésio",
      doctor_key: null,
      text: "Passei o magnésio para o almoço. Quero ver nas próximas semanas se o sono e a recuperação mudam. Dormi pior nas noites de jantar tardio.",
    },
  ];
}
