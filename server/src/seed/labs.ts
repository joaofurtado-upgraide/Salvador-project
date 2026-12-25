// Documentos fictícios: 2 análises (Laboratório Exemplo) e 1 relatório de cardiologia em inglês.

import { createHash } from "node:crypto";
import { addDays } from "./dates.js";
import type { Rng } from "./rng.js";

export interface SeedMarker {
  marker: string;
  value: number;
  unit: string;
  ref_low: number | null;
  ref_high: number | null;
  ref_text: string;
  collected_on: string;
}

export interface SeedExtraction {
  doc_date: string;
  lab: string | null;
  doc_type: string;
  markers: SeedMarker[];
}

export interface SeedDocument {
  kind: "lab" | "report";
  filename: string;
  mime_type: string;
  sha256: string;
  size_bytes: number;
  doc_date: string;
  received_at: string;
  extraction: SeedExtraction;
  doctor_key: string | null;
  specialty: string | null;
  archive_text: {
    language: string;
    title: string;
    summary_pt: string;
    tags: string[];
    body: string;
  } | null;
}

// [marcador, unidade, ref_low, ref_high, centro, dispersão, casas decimais]
type Def = [string, string, number | null, number | null, number, number, number];

const CATALOGO: Def[] = [
  ["hemoglobina", "g/dL", 13, 17, 14.8, 0.5, 1],
  ["hematocrito", "%", 40, 52, 44, 1.5, 1],
  ["eritrocitos", "10^12/L", 4.5, 5.9, 4.9, 0.2, 2],
  ["leucocitos", "10^9/L", 4, 11, 6.2, 0.8, 1],
  ["plaquetas", "10^9/L", 150, 400, 235, 25, 0],
  ["vgm", "fL", 80, 98, 90, 2, 1],
  ["glicemia_jejum", "mg/dL", 70, 100, 92, 4, 0],
  ["hba1c", "%", 4, 5.6, 5.3, 0.15, 1],
  ["ureia", "mg/dL", 17, 49, 34, 4, 0],
  ["creatinina", "mg/dL", 0.7, 1.2, 0.95, 0.06, 2],
  ["tfg_estimada", "mL/min/1.73m2", 60, null, 85, 4, 0],
  ["acido_urico", "mg/dL", 3.5, 7.2, 5.6, 0.4, 1],
  ["colesterol_total", "mg/dL", null, 190, 176, 8, 0],
  ["colesterol_ldl", "mg/dL", null, 116, 100, 6, 0],
  ["colesterol_hdl", "mg/dL", 40, null, 52, 4, 0],
  ["trigliceridos", "mg/dL", null, 150, 110, 12, 0],
  ["tgo_ast", "U/L", 5, 40, 24, 3, 0],
  ["tgp_alt", "U/L", 5, 41, 26, 4, 0],
  ["ggt", "U/L", 8, 61, 28, 5, 0],
  ["fosfatase_alcalina", "U/L", 40, 129, 72, 8, 0],
  ["bilirrubina_total", "mg/dL", 0.2, 1.2, 0.7, 0.1, 1],
  ["sodio", "mmol/L", 136, 145, 140, 1, 0],
  ["potassio", "mmol/L", 3.5, 5.1, 4.3, 0.2, 1],
  ["calcio", "mg/dL", 8.6, 10.2, 9.5, 0.2, 1],
  ["magnesio_serico", "mg/dL", 1.6, 2.6, 2.0, 0.1, 1],
  ["ferro", "ug/dL", 65, 175, 100, 12, 0],
  ["ferritina", "ng/mL", 30, 400, 150, 30, 0],
  ["vitamina_d_25oh", "ng/mL", 30, 100, 45, 5, 0],
  ["vitamina_b12", "pg/mL", 197, 771, 420, 40, 0],
  ["tsh", "uUI/mL", 0.27, 4.2, 2.1, 0.3, 2],
  ["psa_total", "ng/mL", null, 4, 1.4, 0.2, 2],
  ["t4_livre", "ng/dL", 0.93, 1.7, 1.25, 0.08, 2],
];

/** Valores fora da referência (exatamente 2 na análise mais recente). */
const FORA_ANTIGA: Record<string, number> = {
  colesterol_ldl: 142,
  colesterol_total: 214,
  vitamina_d_25oh: 22,
};
const FORA_RECENTE: Record<string, number> = { colesterol_ldl: 131, acido_urico: 7.6 };
/** A análise antiga tem menos marcadores. */
const SO_NA_RECENTE = new Set([
  "psa_total",
  "t4_livre",
  "magnesio_serico",
  "vitamina_b12",
  "tsh",
  "ferritina",
]);

function refTexto(lo: number | null, hi: number | null): string {
  if (lo !== null && hi !== null) return `${lo} - ${hi}`;
  return hi !== null ? `< ${hi}` : `> ${lo}`;
}

function arredondar(v: number, casas: number): number {
  const f = 10 ** casas;
  return Math.round(v * f) / f;
}

function analise(rng: Rng, docDate: string, fora: Record<string, number>, recente: boolean) {
  const markers: SeedMarker[] = [];
  for (const [marker, unit, lo, hi, centro, disp, casas] of CATALOGO) {
    if (!recente && SO_NA_RECENTE.has(marker)) continue;
    const u = rng.range(-1, 1);
    const valor = fora[marker] ?? arredondar(centro + disp * u, casas);
    markers.push({
      marker,
      value: valor,
      unit,
      ref_low: lo,
      ref_high: hi,
      ref_text: refTexto(lo, hi),
      collected_on: docDate,
    });
  }
  return markers;
}

function sha(conteudo: string): string {
  return createHash("sha256").update(conteudo).digest("hex");
}

function documento(
  kind: SeedDocument["kind"],
  filename: string,
  docDate: string,
  extraction: SeedExtraction,
  extra: Pick<SeedDocument, "doctor_key" | "specialty" | "archive_text">,
): SeedDocument {
  const conteudo = JSON.stringify({
    filename,
    extraction,
    texto: extra.archive_text?.body ?? null,
  });
  return {
    kind,
    filename,
    mime_type: "application/pdf",
    sha256: sha(conteudo),
    size_bytes: Buffer.byteLength(conteudo),
    doc_date: docDate,
    received_at: `${docDate}T12:00:00.000Z`,
    extraction,
    ...extra,
  };
}

export function buildDocuments(rng: Rng, anchor: string): SeedDocument[] {
  const r = rng.fork("documentos");
  const d1 = addDays(anchor, -80);
  const d2 = addDays(anchor, -14);
  const d3 = addDays(anchor, -26);
  const nenhum = { doctor_key: null, specialty: null, archive_text: null };
  const lab1 = documento(
    "lab",
    `analises-${d1}.pdf`,
    d1,
    {
      doc_date: d1,
      lab: "Laboratório Exemplo",
      doc_type: "analises",
      markers: analise(r, d1, FORA_ANTIGA, false),
    },
    nenhum,
  );
  const lab2 = documento(
    "lab",
    `analises-${d2}.pdf`,
    d2,
    {
      doc_date: d2,
      lab: "Laboratório Exemplo",
      doc_type: "analises",
      markers: analise(r, d2, FORA_RECENTE, true),
    },
    nenhum,
  );
  const hsCrp = arredondar(r.range(1.1, 1.7), 1);
  const corpo = [
    "Cardiology consultation report (fictional demo document)",
    "",
    "Referring physician: Dr. Exemplo Cardio. Patient: male, 60 years old, mild hypertension on treatment.",
    "Reason for visit: routine cardiovascular risk review.",
    "",
    "Findings: resting blood pressure 128/80 mmHg, regular rhythm, no murmurs. ECG: sinus rhythm, no acute changes.",
    `High-sensitivity C-reactive protein (hs-CRP): ${hsCrp} mg/L (reference < 3.0 mg/L), consistent with low inflammatory risk.`,
    "LDL cholesterol remains slightly above target; lifestyle measures and a repeat lipid panel in three months are advised.",
    "",
    "Plan: continue current medication, keep home blood pressure log twice a week, follow-up in six months.",
  ].join("\n");
  const relatorio = documento(
    "report",
    `cardiology-report-${d3}.pdf`,
    d3,
    {
      doc_date: d3,
      lab: null,
      doc_type: "relatorio_medico",
      markers: [
        {
          marker: "hs_crp",
          value: hsCrp,
          unit: "mg/L",
          ref_low: null,
          ref_high: 3,
          ref_text: "< 3.0",
          collected_on: d3,
        },
      ],
    },
    {
      doctor_key: "cardio",
      specialty: "cardiologia",
      archive_text: {
        language: "en",
        title: "Cardiology consultation report",
        summary_pt:
          "Consulta de cardiologia: tensão arterial controlada, ECG normal e hs-CRP baixa. O LDL está ligeiramente acima do objetivo; repetir o perfil lipídico daqui a três meses.",
        tags: ["cardiologia", "hs_crp", "consulta"],
        body: corpo,
      },
    },
  );
  return [lab1, lab2, relatorio];
}
