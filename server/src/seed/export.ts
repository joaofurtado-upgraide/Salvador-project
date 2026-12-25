// Exportação para o dataset de UI (E7): dias relativos à âncora (day_offset), sem datas absolutas.

import { diffDays } from "./dates.js";
import type { GeneratedData } from "./generate.js";

export interface ExportMetric {
  value: number;
  unit: string;
  source_used: string;
  source_values: { whoop: number | null; oura: number | null };
  divergent: boolean;
}

export interface ExportDay {
  day_offset: number;
  metrics: Record<string, ExportMetric>;
  intakes: { supplement: string; block: string; status: string }[];
  measurements: { type: string; values: Record<string, number>; time_utc: string }[];
}

export interface ExportSupplement {
  name: string;
  reason: string;
  started_day_offset: number;
  versions: {
    valid_from_offset: number;
    valid_to_offset: number | null;
    dose: string;
    form: string;
    block: string;
    with_food: boolean;
  }[];
  changes: {
    change_type: string;
    field: string | null;
    before: unknown;
    after: unknown;
    effective_day_offset: number;
  }[];
}

export interface ExportData {
  generator_version: string;
  seed: string;
  days: ExportDay[];
  supplements: ExportSupplement[];
  lab_reports: {
    day_offset: number;
    lab: string | null;
    markers: {
      marker: string;
      value: number;
      unit: string;
      ref_low: number | null;
      ref_high: number | null;
      ref_text: string;
    }[];
  }[];
}

export function buildExport(data: GeneratedData): ExportData {
  const off = (dia: string) => diffDays(dia, data.anchor_date);
  const nome = new Map(data.supplements.map((s) => [s.key, s.name]));
  const days: ExportDay[] = data.days.map((day) => ({
    day_offset: off(day),
    metrics: Object.fromEntries(
      data.metrics
        .filter((m) => m.day === day)
        .map((m) => [
          m.metric,
          {
            value: m.value,
            unit: m.unit,
            source_used: m.source_used,
            source_values: m.source_values,
            divergent: m.divergent,
          },
        ]),
    ),
    intakes: data.intakes
      .filter((i) => i.day === day)
      .map((i) => ({
        supplement: nome.get(i.supplement_key) as string,
        block: i.block,
        status: i.status,
      })),
    measurements: data.measurements
      .filter((m) => m.measured_at.slice(0, 10) === day)
      .map((m) => ({ type: m.type, values: m.values, time_utc: m.measured_at.slice(11, 16) })),
  }));
  return {
    generator_version: data.generator_version,
    seed: data.seed,
    days,
    supplements: data.supplements.map((s) => ({
      name: s.name,
      reason: s.reason,
      started_day_offset: off(s.started_on),
      versions: s.versions.map((v) => ({
        valid_from_offset: off(v.valid_from),
        valid_to_offset: v.valid_to ? off(v.valid_to) : null,
        dose: v.dose,
        form: v.form,
        block: v.block,
        with_food: v.with_food,
      })),
      changes: s.changes.map((c) => ({
        change_type: c.change_type,
        field: c.field,
        before: c.before,
        after: c.after,
        effective_day_offset: off(c.effective_date),
      })),
    })),
    lab_reports: data.documents
      .filter((d) => d.kind === "lab")
      .map((d) => ({
        day_offset: off(d.doc_date),
        lab: d.extraction.lab,
        markers: d.extraction.markers.map((m) => ({
          marker: m.marker,
          value: m.value,
          unit: m.unit,
          ref_low: m.ref_low,
          ref_high: m.ref_high,
          ref_text: m.ref_text,
        })),
      }))
      .sort((a, b) => a.day_offset - b.day_offset),
  };
}
