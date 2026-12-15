// Verificação determinística da extração do LLM. Função pura: sem base de dados, sem relógio.
// O LLM só transcreve; aqui converte-se (units.ts) e assinala-se o que não bate certo.
import { normalizeLabFlag, refStatus } from "../markers/ref-status.js";
import { findMarker, getMarker, normalizeName } from "../markers/dictionary.js";
import { convertMarker, convertReference } from "../markers/units.js";
import type { LlmExtraction, LlmMarker } from "./extract-schema.js";

export type MarkerFlag =
  | "unknown_marker"
  | "unit_unknown"
  | "value_mismatch"
  | "implausible"
  | "ref_invalid"
  | "date_invalid"
  | "illegible"
  | "date_inferred"
  | "key_mismatch"
  | "ref_mismatch";

export interface VerifiedMarker {
  /** Chave do dicionário, ou o nome impresso normalizado se for desconhecido. */
  marker: string;
  printed_name: string;
  value: number | null;
  /** Valor impresso, só quando o número sozinho não o diz (qualitativo ou com comparador). */
  value_text: string | null;
  comparator: "<" | ">" | null;
  /** Unidade impressa. */
  unit: string;
  value_converted: number | null;
  unit_converted: string | null;
  ref_low: number | null;
  ref_high: number | null;
  ref_low_converted: number | null;
  ref_high_converted: number | null;
  ref_text: string | null;
  lab_flag: string | null;
  collected_on: string | null;
  page: number | null;
  flags: MarkerFlag[];
  out_of_range: "low" | "high" | null;
}

export interface VerifiedExtraction {
  doc_date: string;
  doc_date_missing: boolean;
  markers: VerifiedMarker[];
  marker_count: number;
  out_of_range_count: number;
}

export interface VerifyOptions {
  /** "Hoje" em Lisboa (AAAA-MM-DD). */
  today: string;
  /** Data de receção, se faltar a data do documento. */
  fallbackDate?: string;
}

const ISO = /^(\d{4})-(\d{2})-(\d{2})$/;

function validDate(s: string | null | undefined, today: string): s is string {
  if (!s) return false;
  const p = ISO.exec(s);
  if (!p) return false;
  const d = new Date(`${s}T00:00:00Z`);
  if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== s) return false;
  return s >= "1900-01-01" && s <= today;
}

/** Leituras possíveis do número impresso ("1.234" é 1234 ou 1,234). Vazio se não há número. */
export function numberCandidates(texto: string): number[] {
  const t = /-?\d[\d.,]*/.exec(texto)?.[0]?.replace(/[.,]+$/, "");
  if (!t) return [];
  const out = new Set<number>();
  const lastDot = t.lastIndexOf(".");
  const lastComma = t.lastIndexOf(",");
  if (lastDot >= 0 && lastComma >= 0) {
    const dec = lastDot > lastComma ? "." : ",";
    const mil = dec === "." ? "," : ".";
    out.add(Number(t.replaceAll(mil, "").replace(dec, ".")));
  } else if (lastDot >= 0 || lastComma >= 0) {
    const sep = lastDot >= 0 ? "." : ",";
    const partes = t.split(sep);
    if (partes.length > 2) {
      out.add(Number(partes.join("")));
    } else {
      out.add(Number(t.replace(sep, ".")));
      if ((partes[1] as string).length === 3) out.add(Number(partes.join("")));
    }
  } else {
    out.add(Number(t));
  }
  return [...out].filter(Number.isFinite);
}

const perto = (a: number, b: number): boolean =>
  Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a), Math.abs(b));

/** Regra única (markers/ref-status): referência numérica primeiro, sem ela o sinal H/L. */
function foraDaReferencia(
  value: number | null,
  comparator: "<" | ">" | null,
  low: number | null,
  high: number | null,
  sinal: string | null,
): "low" | "high" | null {
  const e = refStatus(value, low, high, comparator, normalizeLabFlag(sinal));
  return e === "low" || e === "high" ? e : null;
}

/** Todos os números de um texto impresso (limites de referência), com as leituras ambíguas. */
function printedNumbers(texto: string): number[] {
  return (texto.match(/-?\d[\d.,]*/g) ?? []).flatMap((t) => {
    const n = numberCandidates(t);
    return t.startsWith("-") ? [...n, ...n.map(Math.abs)] : n;
  });
}

function verifyMarker(
  l: LlmMarker,
  docDate: string,
  today: string,
  docDateInferred: boolean,
): VerifiedMarker {
  const flags: MarkerFlag[] = [];
  const nome = l.printed_name.trim();

  // Chave: a do LLM se existir no dicionário; senão o fallback por nome (nunca por siglas curtas).
  const porNome = findMarker(nome);
  const daChave = l.key ? getMarker(l.key) : undefined;
  const m = daChave ?? (l.key ? findMarker(l.key) : undefined) ?? porNome;
  if (!m) flags.push("unknown_marker");
  // A chave do LLM não é de fiar: se o nome impresso diz outra coisa, é um aviso.
  if (daChave && porNome && porNome.key !== daChave.key) flags.push("key_mismatch");
  const marker = m ? m.key : normalizeName(nome).replaceAll(" ", "_") || "desconhecido";

  const value = l.value !== null && Number.isFinite(l.value) ? l.value : null;
  const impresso = l.printed_value.trim();
  const candidatos = numberCandidates(impresso);
  if (
    candidatos.length === 0
      ? value !== null
      : value === null || !candidatos.some((c) => perto(c, value))
  ) {
    flags.push("value_mismatch");
  }

  const unit = (l.unit ?? "").trim();
  let value_converted: number | null = null;
  let unit_converted: string | null = null;
  let ref_low_converted: number | null = null;
  let ref_high_converted: number | null = null;

  const limitesOk = [l.ref_low, l.ref_high].every((x) => x === null || Number.isFinite(x));
  if (!limitesOk || (l.ref_low !== null && l.ref_high !== null && l.ref_low > l.ref_high)) {
    flags.push("ref_invalid");
  }

  // Os limites numéricos têm de aparecer na referência impressa (o LLM transcreve, não calcula).
  const refNumeros = printedNumbers(l.ref_printed ?? "");
  for (const lim of [l.ref_low, l.ref_high]) {
    if (lim !== null && Number.isFinite(lim) && !refNumeros.some((n) => perto(n, lim))) {
      if (!flags.includes("ref_mismatch")) flags.push("ref_mismatch");
    }
  }

  if (m && value !== null) {
    const c = convertMarker(m.key, value, unit);
    if ("error" in c) {
      flags.push("unit_unknown");
    } else {
      value_converted = c.value;
      unit_converted = c.unit;
      if (c.value < m.plausible_low || c.value > m.plausible_high) flags.push("implausible");
      if (limitesOk) {
        const r = convertReference(m.key, { low: l.ref_low, high: l.ref_high }, unit);
        if (!("error" in r)) {
          ref_low_converted = r.low;
          ref_high_converted = r.high;
        }
      }
    }
  }

  let collected_on: string | null;
  if (l.collected_on === null || l.collected_on.trim() === "") {
    collected_on = docDate;
    // Só é palpite se a própria data do documento foi inferida.
    if (docDateInferred) flags.push("date_inferred");
  } else if (validDate(l.collected_on, today)) {
    collected_on = l.collected_on;
  } else {
    collected_on = null;
    flags.push("date_invalid");
  }
  if (l.legibility === "duvidosa") flags.push("illegible");

  const refLow = l.ref_low !== null && Number.isFinite(l.ref_low) ? l.ref_low : null;
  const refHigh = l.ref_high !== null && Number.isFinite(l.ref_high) ? l.ref_high : null;
  return {
    marker,
    printed_name: nome,
    value,
    value_text: value === null || l.comparator !== null ? impresso : null,
    comparator: l.comparator,
    unit,
    value_converted,
    unit_converted,
    ref_low: refLow,
    ref_high: refHigh,
    ref_low_converted,
    ref_high_converted,
    ref_text: l.ref_printed?.trim() ? l.ref_printed.trim() : null,
    lab_flag: l.lab_flag?.trim() ? l.lab_flag.trim() : null,
    collected_on,
    page: l.page,
    flags,
    out_of_range: foraDaReferencia(value, l.comparator, refLow, refHigh, l.lab_flag),
  };
}

export function verifyExtraction(
  ext: Pick<LlmExtraction, "doc_date" | "markers">,
  opts: VerifyOptions,
): VerifiedExtraction {
  let doc_date: string;
  let doc_date_missing = false;
  if (validDate(ext.doc_date, opts.today)) {
    doc_date = ext.doc_date;
  } else {
    doc_date_missing = true;
    const colheitas = ext.markers
      .map((x) => x.collected_on)
      .filter((d) => validDate(d, opts.today));
    doc_date = colheitas.sort().at(-1) ?? opts.fallbackDate ?? opts.today;
  }
  const markers = ext.markers.map((x) => verifyMarker(x, doc_date, opts.today, doc_date_missing));
  return {
    doc_date,
    doc_date_missing,
    markers,
    marker_count: markers.length,
    out_of_range_count: markers.filter((x) => x.out_of_range !== null).length,
  };
}
