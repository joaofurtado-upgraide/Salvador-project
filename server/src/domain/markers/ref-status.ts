// Estado de um valor face à referência do laboratório. Módulo puro (sem base de dados).

export type RefStatus = "low" | "normal" | "high" | "unknown";

/**
 * Única regra de ref_status e out_of_range (espelhada em SQL por factos.ref_status, com teste de
 * paridade). 1.º a referência numérica, na unidade original: com comparador (< ou >) o valor real
 * é só um limite ("< x" só decide se x já está abaixo de ref_low; "> x" se já está acima de
 * ref_high). 2.º, só sem referência numérica nenhuma, o sinal impresso (H/L). Senão unknown.
 */
export function refStatus(
  v: number | null,
  low: number | null,
  high: number | null,
  comparator: "<" | ">" | null = null,
  labFlag: "H" | "L" | null = null,
): RefStatus {
  if (low === null && high === null) {
    return labFlag === "H" ? "high" : labFlag === "L" ? "low" : "unknown";
  }
  if (v === null) return "unknown";
  if (comparator === "<") return low !== null && v < low ? "low" : "unknown";
  if (comparator === ">") return high !== null && v > high ? "high" : "unknown";
  if (low !== null && v < low) return "low";
  if (high !== null && v > high) return "high";
  return "normal";
}

/** Normaliza o sinal impresso pelo laboratório (H, HH, alto, ↑, L, baixo...) para H/L. */
export function normalizeLabFlag(s: string | null | undefined): "H" | "L" | null {
  const t = s?.trim() ?? "";
  if (/^(h|hh|alto|elevado|high|↑|\*\*?h)/i.test(t)) return "H";
  if (/^(l|ll|baixo|low|↓|\*\*?l)/i.test(t)) return "L";
  return null;
}
