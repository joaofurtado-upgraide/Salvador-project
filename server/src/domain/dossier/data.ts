// Dossiê para o médico (E6): os dados de cada secção, todos de SQL, com a origem de cada valor.
// Reutiliza as leituras que já existem (perfil, suplementos, análises com ref_status, métricas
// por marca, medições). Nenhum texto da AI e nenhuma interpretação (G5): só factos em tabelas.
import { z } from "zod";
import type { Queryable } from "../../db/db.js";
import { fitToBudget, MAX_RESPONSE_CHARS } from "../budget.js";
import { getDoctor } from "../doctors.js";
import { DomainError } from "../errors.js";
import { listLabMarkers } from "../documents.js";
import { getMarker } from "../markers/dictionary.js";
import { getMeasurements, MEASUREMENT_TYPES } from "../measurements.js";
import { METRICS_CATALOG } from "../metrics-catalog.js";
import { getMetrics } from "../metrics-read.js";
import { getProfile, type MedicationItem } from "../profile-read.js";
import { getSupplementChanges, getSupplements } from "../supplements-read.js";
import { addDays, daysBetween, lisbonDay, lisbonParts } from "../time.js";
import { DOSSIER_LANGUAGES, metricName, metricUnit, type DossierLanguage } from "./i18n.js";

export const DOSSIER_SECTIONS = [
  "medication",
  "supplements",
  "labs",
  "metrics",
  "measurements",
] as const;
export type DossierSection = (typeof DOSSIER_SECTIONS)[number];

const MAX_DIAS = 1096; // 3 anos, como as métricas
const DIAS_OMISSAO = 365;
const METRICAS_POR_PEDIDO = 6;
/**
 * Tetos próprios do dossiê (o PDF não tem o orçamento de 100 000 caracteres das ferramentas, QR7):
 * 3 anos de medições diárias cabem; o teto só protege o limite de 8 MiB do PDF. Se cortar, o PDF avisa.
 */
const MAX_MEDICOES_POR_TIPO = 5000;
const MAX_MUDANCAS = 2000;

export const dossierInput = z
  .strictObject({
    specialty: z
      .string()
      .trim()
      .min(1)
      .max(120)
      .optional()
      .describe(
        'Especialidade do médico (ex.: "cardiologia"), só para a capa. Se vier doctor_id, vale a do médico.',
      ),
    from: z.iso
      .date()
      .optional()
      .describe("Primeiro dia, YYYY-MM-DD. Omissão: 364 dias antes de to."),
    to: z.iso.date().optional().describe("Último dia, YYYY-MM-DD. Omissão: hoje (Europe/Lisbon)."),
    language: z
      .enum(DOSSIER_LANGUAGES)
      .optional()
      .describe("Língua do dossiê: pt, en, es ou fr. Omissão: a do médico (doctor_id), senão pt."),
    doctor_id: z.uuid().optional().describe("Id do médico (de get_profile): capa e língua."),
    sections: z
      .array(z.enum(DOSSIER_SECTIONS))
      .min(1)
      .max(DOSSIER_SECTIONS.length)
      .optional()
      .describe(
        "Secções a incluir: medication, supplements, labs, metrics, measurements. Omissão: todas.",
      ),
    patient_name: z
      .string()
      .trim()
      .min(1)
      .max(120)
      .optional()
      .describe("Nome do utilizador para a capa do PDF (não fica na auditoria nem noutra tabela)."),
  })
  .refine((v) => !v.from || !v.to || v.from <= v.to, {
    message: "from tem de ser anterior ou igual a to",
    path: ["to"],
  })
  .refine((v) => !v.from || !v.to || daysBetween(v.from, v.to) <= MAX_DIAS, {
    message: "o intervalo máximo é de 3 anos",
    path: ["to"],
  });

export type DossierInput = z.output<typeof dossierInput>;

export interface DossierCover {
  patient_name: string | null;
  age: number | null;
  specialty: string | null;
  doctor: {
    id: string;
    name: string;
    specialty: string | null;
    clinic: string | null;
  } | null;
  from: string;
  to: string;
  generated_on: string;
}

export interface DossierMedication {
  name: string;
  dose: string | null;
  schedule: string | null;
  started_on: string | null;
  stopped_on: string | null;
}

export interface DossierSupplement {
  name: string;
  dose: string;
  form: string | null;
  with_food: boolean | null;
  block: string;
  started_on: string;
}

export interface DossierSupplementChange {
  effective_date: string;
  supplement: string;
  change_type: "start" | "dose" | "time" | "form" | "food" | "reminder" | "stop" | "resume";
  field: string | null;
  before: string | null;
  after: string | null;
}

export interface DossierLabRow {
  marker: string;
  loinc: string | null;
  value: number | null;
  value_text: string | null;
  comparator: "<" | ">" | null;
  unit: string | null;
  ref_low: number | null;
  ref_high: number | null;
  ref_text: string | null;
  ref_status: "low" | "normal" | "high" | "unknown";
  origin_document: string | null;
}

export interface DossierLabGroup {
  collected_on: string;
  lab: string | null;
  rows: DossierLabRow[];
}

export interface DossierMetricMonth {
  month: string;
  /** Média da Whoop; só nas métricas físicas (comparáveis entre marcas). */
  whoop: number | null;
  oura: number | null;
  /** Só nas métricas de uma marca (Recovery, Readiness, Strain...). */
  value: number | null;
  days_with_data: number;
}

export interface DossierMetric {
  key: string;
  name: string;
  unit: string;
  kind: "physical" | "brand_score";
  /** A marca dona, nas métricas de uma marca. */
  brand: "whoop" | "oura" | null;
  months: DossierMetricMonth[];
}

export interface DossierMeasurementRow {
  measured_on: string;
  time: string;
  values: Record<string, number>;
  origin: "voz" | "atalho" | "setup";
}

export interface DossierMeasurementGroup {
  type: (typeof MEASUREMENT_TYPES)[number];
  count: number;
  truncated: boolean;
  rows: DossierMeasurementRow[];
}

export interface DossierData {
  language: DossierLanguage;
  sections: DossierSection[];
  cover: DossierCover;
  medication?: { current: DossierMedication[]; changes: DossierMedication[] };
  supplements?: {
    current: DossierSupplement[];
    changes: DossierSupplementChange[];
    /** true: havia mais mudanças do que o teto do dossiê (ficaram as mais recentes). */
    changes_truncated: boolean;
  };
  labs?: DossierLabGroup[];
  metrics?: DossierMetric[];
  measurements?: DossierMeasurementGroup[];
  /**
   * true: a resposta de get_dossier_data foi cortada para caber nos 100 000 caracteres (QR7). O PDF
   * não tem esse corte; só tem o teto de linhas (medições e mudanças), e avisa onde o aplica.
   */
  truncated: boolean;
}

/** Valor legível de um lado de uma mudança de suplemento (null se o campo não existe). */
function ladoDaMudanca(v: unknown, campo: string): string | null {
  if (campo === "with_food") return v === true ? "yes" : v === false ? "no" : null;
  if (typeof v === "string" && v !== "") return v;
  if (typeof v === "number") return String(v);
  return null;
}

const CAMPO_POR_TIPO: Record<string, string> = {
  dose: "dose",
  time: "block",
  form: "form",
  food: "with_food",
  reminder: "reminder_delay_min",
};

/** Resolve a língua: pedido, senão a do médico, senão pt. */
export function resolveLanguage(
  requested: DossierLanguage | undefined,
  doctorLanguage: string | null | undefined,
): DossierLanguage {
  if (requested) return requested;
  const l = doctorLanguage as DossierLanguage | null | undefined;
  return l && (DOSSIER_LANGUAGES as readonly string[]).includes(l) ? l : "pt";
}

/**
 * Junta os dados do dossiê (todos de SQL). `input` já validado por `dossierInput`. Lança
 * NOT_FOUND se o médico não existe.
 */
export async function collectDossierData(
  db: Queryable,
  input: DossierInput,
  now: Date,
): Promise<DossierData> {
  const hoje = lisbonDay(now);
  const to = input.to ?? hoje;
  const from = input.from ?? addDays(to, -(DIAS_OMISSAO - 1));
  if (from > to) {
    throw new DomainError(
      "VALIDATION",
      "Dados inválidos. to: from tem de ser anterior ou igual a to",
    );
  }
  if (daysBetween(from, to) > MAX_DIAS) {
    throw new DomainError("VALIDATION", "Dados inválidos. to: o intervalo máximo é de 3 anos");
  }
  const sections = DOSSIER_SECTIONS.filter((s) => !input.sections || input.sections.includes(s));

  const medico = input.doctor_id ? await getDoctor(db, input.doctor_id) : null;
  if (input.doctor_id && !medico) throw new DomainError("NOT_FOUND", "Médico não encontrado.");
  const language = resolveLanguage(input.language, medico?.language);

  // O perfil serve a capa (idade) e a medicação.
  const perfil = await getProfile(db, { include_stopped: true }, now);
  const cover: DossierCover = {
    patient_name: input.patient_name ?? null,
    age: perfil.profile?.age ?? null,
    specialty: medico?.specialty ?? input.specialty ?? null,
    doctor: medico
      ? { id: medico.id, name: medico.name, specialty: medico.specialty, clinic: medico.clinic }
      : null,
    from,
    to,
    generated_on: hoje,
  };
  const data: DossierData = { language, sections, cover, truncated: false };

  if (sections.includes("medication")) {
    const todas: MedicationItem[] = [...perfil.medication, ...(perfil.stopped ?? [])];
    const item = (m: MedicationItem): DossierMedication => ({
      name: m.name,
      dose: m.dose,
      schedule: m.schedule,
      started_on: m.started_on,
      stopped_on: m.stopped_on,
    });
    const noPeriodo = (d: string | null) => d !== null && d >= from && d <= to;
    data.medication = {
      current: perfil.medication.map(item),
      changes: todas
        .filter((m) => noPeriodo(m.started_on) || noPeriodo(m.stopped_on))
        .map(item)
        .sort((a, b) => (a.started_on ?? "").localeCompare(b.started_on ?? "")),
    };
  }

  if (sections.includes("supplements")) {
    const [atuais, mudancas] = await Promise.all([
      getSupplements(db, { include_stopped: false }, now),
      getSupplementChanges(db, { from, to }, { maxRows: MAX_MUDANCAS }),
    ]);
    data.supplements = {
      changes_truncated: mudancas.truncated,
      current: atuais.blocks.flatMap((b) =>
        b.supplements.map((s): DossierSupplement => ({
          name: s.name,
          dose: s.dose,
          form: s.form,
          with_food: s.with_food,
          block: b.key,
          started_on: s.started_on,
        })),
      ),
      changes: mudancas.changes
        .map((c): DossierSupplementChange => {
          const campo = c.field ?? CAMPO_POR_TIPO[c.change_type] ?? "";
          return {
            effective_date: c.effective_date,
            supplement: c.supplement,
            change_type: c.change_type,
            field: campo || null,
            before: campo ? ladoDaMudanca(c.before?.[campo], campo) : null,
            after: campo ? ladoDaMudanca(c.after?.[campo], campo) : null,
          };
        })
        .sort(
          (a, b) =>
            a.effective_date.localeCompare(b.effective_date) ||
            a.supplement.localeCompare(b.supplement),
        ),
    };
  }

  if (sections.includes("labs")) {
    // listLabMarkers: só confirmados e não substituídos, com ref_status (regra única, em SQL).
    const linhas = await listLabMarkers(db, { from, to });
    const grupos = new Map<string, DossierLabGroup>();
    for (const l of linhas) {
      const chave = `${l.collected_on}\u0000${l.lab ?? ""}`;
      let g = grupos.get(chave);
      if (!g) {
        g = { collected_on: l.collected_on, lab: l.lab, rows: [] };
        grupos.set(chave, g);
      }
      const dic = getMarker(l.marker);
      g.rows.push({
        marker: dic?.name_pt ?? l.marker,
        loinc: dic?.loinc ?? null,
        value: l.value,
        value_text: l.value_text,
        comparator: l.comparator,
        unit: l.unit_original,
        ref_low: l.ref_low,
        ref_high: l.ref_high,
        ref_text: l.ref_text,
        ref_status: l.ref_status,
        origin_document: l.filename,
      });
    }
    data.labs = [...grupos.values()]
      .map((g) => ({ ...g, rows: g.rows.sort((a, b) => a.marker.localeCompare(b.marker)) }))
      .sort(
        (a, b) =>
          a.collected_on.localeCompare(b.collected_on) || (a.lab ?? "").localeCompare(b.lab ?? ""),
      );
  }

  if (sections.includes("metrics")) {
    const chaves = METRICS_CATALOG.map((m) => m.key);
    const metricas: DossierMetric[] = [];
    for (let i = 0; i < chaves.length; i += METRICAS_POR_PEDIDO) {
      const r = await getMetrics(
        db,
        {
          metrics: chaves.slice(i, i + METRICAS_POR_PEDIDO),
          from,
          to,
          granularity: "month",
        },
        now,
      );
      for (const m of r.metrics) {
        if (m.series.length === 0) continue;
        const def = METRICS_CATALOG.find((d) => d.key === m.key);
        const marca = def?.kind === "brand_score" ? (def.sources[0] ?? null) : null;
        metricas.push({
          key: m.key,
          name: metricName(m.key, m.name, language),
          unit: metricUnit(m.unit, language),
          kind: m.kind,
          brand: marca,
          months: m.series.map((p) => ({
            month: p.period_start.slice(0, 7),
            whoop: m.kind === "physical" ? p.whoop : null,
            oura: m.kind === "physical" ? p.oura : null,
            value: m.kind === "brand_score" ? p.value : null,
            days_with_data: p.days_with_data,
          })),
        });
      }
    }
    data.metrics = metricas;
  }

  if (sections.includes("measurements")) {
    const grupos: DossierMeasurementGroup[] = [];
    for (const type of MEASUREMENT_TYPES) {
      const r = await getMeasurements(db, { type, from, to }, now, {
        maxRows: MAX_MEDICOES_POR_TIPO,
      });
      if (r.count === 0) continue;
      grupos.push({
        type,
        count: r.count,
        truncated: r.truncated,
        rows: r.measurements.map((m) => {
          const p = lisbonParts(new Date(m.measured_at));
          const hh = String(Math.floor(p.minutos / 60)).padStart(2, "0");
          const mm = String(p.minutos % 60).padStart(2, "0");
          return { measured_on: p.day, time: `${hh}:${mm}`, values: m.values, origin: m.origin };
        }),
      });
    }
    data.measurements = grupos;
  }

  return data;
}

/** Parte do orçamento de resposta (QR7) reservada às medições; o resto é das análises. */
const ORCAMENTO_MEDICOES = 30_000;

/**
 * `get_dossier_data`: os mesmos dados, cortados para caber na resposta (QR7). Ficam as medições
 * e as colheitas mais recentes; as médias mensais e as mudanças são pequenas. O PDF nunca é cortado.
 */
export async function getDossierData(
  db: Queryable,
  input: DossierInput,
  now: Date,
): Promise<DossierData> {
  const data = await collectDossierData(db, input, now);
  if (JSON.stringify(data).length <= MAX_RESPONSE_CHARS) return data;

  let medicoes = data.measurements;
  if (medicoes) {
    const original = medicoes;
    // Menos linhas por tipo (as mais recentes) até caberem.
    for (const teto of [300, 150, 75, 40, 20, 10, 5, 0]) {
      medicoes = original.map((g) => ({ ...g, rows: teto === 0 ? [] : g.rows.slice(-teto) }));
      if (JSON.stringify(medicoes).length <= ORCAMENTO_MEDICOES) break;
    }
  }
  const base: DossierData = { ...data, truncated: true };
  if (medicoes) base.measurements = medicoes;
  if (!data.labs) return base;
  // Colheitas mais recentes primeiro; cabem as que couberem (um grupo nunca é cortado a meio).
  const recentes = [...data.labs].reverse();
  const { kept } = fitToBudget(recentes, (gs) => ({ ...base, labs: gs }));
  return { ...base, labs: kept.reverse() };
}
