// Leitura: análises confirmadas (marcadores), por valor mais recente ou histórico.
import { z } from "zod";
import type { Queryable } from "../db/db.js";
import { fitToBudget } from "./budget.js";
import { listLabMarkers } from "./documents.js";
import type { RefStatus } from "./markers/ref-status.js";

export type { RefStatus };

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
  /** Estado face à referência do laboratório (G5: sem valores ótimos). `unknown` sem referência numérica. */
  ref_status: RefStatus;
  collected_on: string;
  lab: string | null;
  document_id: string;
  origin: string;
  /**
   * Variação em % face ao valor anterior do mesmo marcador na mesma unidade original (colheita
   * anterior). Nula na primeira colheita, com comparador, ou se o anterior é 0.
   */
  variation_pct: number | null;
}

export interface LabsResult {
  view: "latest" | "history";
  count: number;
  out_of_range_count: number;
  labs: LabRow[];
  /** true: havia mais linhas do que cabem na resposta (ficaram as colheitas mais recentes). */
  truncated: boolean;
}

export async function getLabs(
  db: Queryable,
  input: z.output<typeof getLabsInput>,
): Promise<LabsResult> {
  const { view, ...filtros } = input;
  // listLabMarkers devolve por ordem de data e marcador: o último de cada marcador é o mais recente.
  const todos = await listLabMarkers(db, filtros);
  // Por ordem de data: o anterior de cada marcador e unidade (valores exatos, sem comparador).
  const anterior = new Map<string, number>();
  const linhas = todos.map((m): LabRow => {
    let variation: number | null = null;
    if (m.value !== null && m.comparator === null) {
      const chave = `${m.marker}\u0000${m.unit_original ?? ""}`;
      const antes = anterior.get(chave);
      if (antes !== undefined && antes !== 0) {
        variation = Math.round((1000 * (m.value - antes)) / Math.abs(antes)) / 10;
      }
      anterior.set(chave, m.value);
    }
    return {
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
      ref_status: m.ref_status,
      collected_on: m.collected_on,
      lab: m.lab,
      document_id: m.document_id,
      origin: m.origin,
      variation_pct: variation,
    };
  });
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
  const resumo = (ls: LabRow[]) => ({
    view,
    count: ls.length,
    out_of_range_count: ls.filter((l) => l.out_of_range !== null).length,
    labs: ls,
  });
  // QR7: cabem as colheitas mais recentes; o resto pede-se com marker, from e to.
  const porRecencia = [...labs].sort((a, b) => b.collected_on.localeCompare(a.collected_on));
  const { kept, cut } = fitToBudget(porRecencia, (ls) => ({ ...resumo(ls), truncated: true }));
  if (!cut) return { ...resumo(labs), truncated: false };
  const ficam = new Set(kept);
  return { ...resumo(labs.filter((l) => ficam.has(l))), truncated: true };
}
