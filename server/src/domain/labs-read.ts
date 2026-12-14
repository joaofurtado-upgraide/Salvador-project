// Leitura: análises confirmadas (marcadores), por valor mais recente ou histórico.
import { z } from "zod";
import type { Queryable } from "../db/db.js";
import { listLabMarkers } from "./documents.js";

export const getLabsInput = z
  .strictObject({
    marker: z.string().trim().min(1).optional().describe("Chave do marcador (ex.: hemoglobina)."),
    from: z.iso.date().optional().describe("Colheita a partir de, YYYY-MM-DD."),
    to: z.iso.date().optional().describe("Colheita até, YYYY-MM-DD."),
    view: z
      .enum(["latest", "history"])
      .default("latest")
      .describe("latest: valor mais recente de cada marcador; history: todos. Omissão: latest."),
  })
  .refine((v) => !v.from || !v.to || v.from <= v.to, {
    message: "from tem de ser anterior ou igual a to",
    path: ["to"],
  });

export interface LabRow {
  marker: string;
  value: number | null;
  value_text: string | null;
  unit: string | null;
  value_converted: number | null;
  unit_converted: string | null;
  ref_low: number | null;
  ref_high: number | null;
  ref_text: string | null;
  out_of_range: "low" | "high" | null;
  collected_on: string;
  lab: string | null;
  document_id: string;
  origin: string;
}

export interface LabsResult {
  view: "latest" | "history";
  count: number;
  out_of_range_count: number;
  labs: LabRow[];
}

export async function getLabs(
  db: Queryable,
  input: z.output<typeof getLabsInput>,
): Promise<LabsResult> {
  const { view, ...filtros } = input;
  // listLabMarkers devolve por ordem de data e marcador: o último de cada marcador é o mais recente.
  const todos = await listLabMarkers(db, filtros);
  const linhas = todos.map((m): LabRow => ({
    marker: m.marker,
    value: m.value,
    value_text: m.value_text,
    unit: m.unit_original,
    value_converted: m.value_converted,
    unit_converted: m.unit_converted,
    ref_low: m.ref_low,
    ref_high: m.ref_high,
    ref_text: m.ref_text,
    out_of_range: m.out_of_range,
    collected_on: m.collected_on,
    lab: m.lab,
    document_id: m.document_id,
    origin: m.origin,
  }));
  let labs: LabRow[];
  if (view === "latest") {
    const ultimo = new Map<string, LabRow>();
    for (const l of linhas) ultimo.set(l.marker, l);
    labs = [...ultimo.values()].sort((a, b) => a.marker.localeCompare(b.marker));
  } else {
    labs = [...linhas].sort(
      (a, b) => a.marker.localeCompare(b.marker) || a.collected_on.localeCompare(b.collected_on),
    );
  }
  return {
    view,
    count: labs.length,
    out_of_range_count: labs.filter((l) => l.out_of_range !== null).length,
    labs,
  };
}
