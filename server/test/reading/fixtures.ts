import { randomUUID } from "node:crypto";
import type { LlmExtraction, LlmMarker } from "../../src/domain/reading/extract-schema.js";

export const pdfBytes = (): Uint8Array<ArrayBuffer> =>
  new TextEncoder().encode(`%PDF-1.7\n${randomUUID()}\ntrailer\n<< /Size 2 >>\n%%EOF`);

export function marcador(over: Partial<LlmMarker> = {}): LlmMarker {
  const r: LlmMarker = {
    printed_name: "Hemoglobina",
    key: "hemoglobina",
    printed_value: "14,8",
    value: 14.8,
    comparator: null,
    unit: "g/dL",
    ref_printed: "13 - 17",
    ref_low: 13,
    ref_high: 17,
    lab_flag: null,
    collected_on: "2026-11-12",
    page: 1,
    legibility: "boa",
    ...over,
  };
  if (over.ref_printed === undefined && ("ref_low" in over || "ref_high" in over)) {
    const f = (n: number | null) =>
      n === null || !Number.isFinite(n) ? null : String(n).replace(".", ",");
    r.ref_printed = [f(r.ref_low), f(r.ref_high)].filter(Boolean).join(" - ") || null;
  }
  return r;
}

export function extracao(over: Partial<LlmExtraction> = {}): LlmExtraction {
  return {
    doc_type: "analises",
    language: "pt",
    lab: "Laboratório Exemplo",
    doctor: null,
    specialty: null,
    doc_date: "2026-11-12",
    summary_pt: "Análises de rotina.",
    tags: ["analises"],
    transcription: "Hemoglobina 14,8 g/dL (13 - 17)",
    markers: [
      marcador(),
      marcador({
        printed_name: "Colesterol LDL",
        key: "colesterol_ldl",
        printed_value: "131",
        value: 131,
        unit: "mg/dL",
        ref_printed: "< 116",
        ref_low: null,
        ref_high: 116,
        lab_flag: "H",
      }),
      marcador({
        printed_name: "Glicose em jejum",
        key: "glicemia_jejum",
        printed_value: "5,3",
        value: 5.3,
        unit: "mmol/L",
        ref_low: 3.9,
        ref_high: 5.6,
      }),
    ],
    ...over,
  };
}
