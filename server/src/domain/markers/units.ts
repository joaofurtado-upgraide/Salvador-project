// Conversão de unidades de análises, 100 % determinística (nunca o LLM).
// Dimensões e massa <-> mol: @lhncbc/ucum-lhc. O resto (HbA1c, UI de vitaminas, mEq/L): fatores
// do dicionário. As unidades impressas normalizam-se para UCUM antes de converter.

import { createRequire } from "node:module";
import { getMarker, type Marker } from "./dictionary.js";

interface UcumResult {
  status: string;
  toVal: number | null;
  code?: string;
}
interface UcumUtils {
  convertUnitTo(
    from: string,
    value: number,
    to: string,
    options?: { molecularWeight?: number | null },
  ): UcumResult;
  validateUnitString(unit: string): { status: string };
}

const require = createRequire(import.meta.url);
let ucumCache: UcumUtils | undefined;
function ucum(): UcumUtils {
  if (!ucumCache) {
    const pkg = require("@lhncbc/ucum-lhc") as {
      UcumLhcUtils: { getInstance(): UcumUtils };
    };
    ucumCache = pkg.UcumLhcUtils.getInstance();
  }
  return ucumCache;
}

export function isValidUcum(code: string): boolean {
  try {
    return ucum().validateUnitString(code).status === "valid";
  } catch {
    return false;
  }
}

const SUPERSCRIPT: Record<string, string> = {
  "⁰": "0",
  "¹": "1",
  "²": "2",
  "³": "3",
  "⁴": "4",
  "⁵": "5",
  "⁶": "6",
  "⁷": "7",
  "⁸": "8",
  "⁹": "9",
};

// Termos simples (já em minúsculas) -> código UCUM.
const TERMOS: Record<string, string> = {
  g: "g",
  mg: "mg",
  ug: "ug",
  mcg: "ug",
  ng: "ng",
  pg: "pg",
  kg: "kg",
  mol: "mol",
  mmol: "mmol",
  umol: "umol",
  nmol: "nmol",
  pmol: "pmol",
  l: "L",
  dl: "dL",
  ml: "mL",
  ul: "uL",
  fl: "fL",
  mm3: "mm3",
  mm: "mm",
  kat: "kat",
  ukat: "ukat",
  nkat: "nkat",
  mkat: "mkat",
  u: "U",
  ku: "kU",
  mu: "mU",
  uu: "uU",
  ui: "[IU]",
  iu: "[IU]",
  kui: "k[IU]",
  kiu: "k[IU]",
  mui: "m[IU]",
  miu: "m[IU]",
  uui: "u[IU]",
  uiu: "u[IU]",
  meq: "meq",
  eq: "eq",
  h: "h",
  min: "min",
  s: "s",
  seg: "s",
  "%": "%",
  mmhg: "mm[Hg]",
  milhoes: "10*6",
  mil: "10*3",
};

function termo(t: string): string {
  const baixo = t.toLowerCase();
  const potencia = /^x?10(?:\^|\*|e)(\d+)$/.exec(baixo);
  if (potencia) return `10*${potencia[1]}`;
  const cem = /^(\d+)(ml|l)$/.exec(baixo);
  if (cem && cem[1] === "100") return `(100.${TERMOS[cem[2] as string]})`;
  return TERMOS[baixo] ?? t;
}

/**
 * Converte a unidade tal como vem impressa ("mg/dl", "x10^9/L", "µUI/mL", "mL/min/1,73 m²")
 * num código UCUM. O que não reconhece segue tal e qual (e falha na validação UCUM).
 */
export function normalizeUnit(impressa: string): string {
  let s = impressa
    .trim()
    .replace(/[µμ]/g, "u")
    .replace(
      /10([⁰¹²³⁴⁵⁶⁷⁸⁹]+)/g,
      (_, sup: string) => `10^${[...sup].map((c) => SUPERSCRIPT[c]).join("")}`,
    )
    .replace(/[⁰¹²³⁴⁵⁶⁷⁸⁹]/g, (c) => SUPERSCRIPT[c] as string)
    .replace(/[õ]/g, "o")
    .replace(/[çÇ]/g, "c")
    .replace(/\s+/g, "");
  s = s.replace(/m\^2/gi, "m2");
  const baixo = s.toLowerCase();
  if (baixo === "" || baixo === "ratio" || baixo === "indice" || baixo === "1") return "1";
  if (/^ml\/min\/1[.,]73m2$/.test(baixo)) return "mL/min/{1.73_m2}";
  if (/^mm\/(1[aª]?hora|1h|h)$/.test(baixo)) return "mm/h";
  // Giga e tera por litro (maiúsculas, ao contrário de g/L).
  if (s === "G/L") return "10*9/L";
  if (s === "T/L") return "10*12/L";
  return (
    s
      .split("/")
      .map(termo)
      .join("/")
      // "g/100mL" -> "g/(100.mL)": o denominador já vem entre parêntesis.
      .replace(/^\//, "/")
  );
}

export type ConvertError = { error: "unit_unknown" | "not_convertible" };
export type ConvertResult = { value: number; unit: string } | ConvertError;
export interface Reference {
  low: number | null;
  high: number | null;
}
export type ConvertReferenceResult = (Reference & { unit: string }) | ConvertError;

/** 10 algarismos significativos: tira o ruído de vírgula flutuante (4.999999999999999 -> 5). */
function limpar(n: number): number {
  return Number(n.toPrecision(10));
}

type Linear = (valor: number) => number;

/** Fator linear de `de` para `para` por UCUM; ou o erro. */
function fatorUcum(
  de: string,
  para: string,
  molarMass: number | null,
): { factor: number } | ConvertError {
  if (de === para) return { factor: 1 };
  // O UCUM recusa converter unidades arbitrárias ([IU]); entre duas unidades em [IU] só há
  // prefixos e volumes, por isso troca-se [IU] por U (mesmo fator) para fazer a conta.
  if (de.includes("[IU]") && para.includes("[IU]")) {
    de = de.replaceAll("[IU]", "U");
    para = para.replaceAll("[IU]", "U");
  }
  let r: UcumResult;
  try {
    r = ucum().convertUnitTo(de, 1, para, { molecularWeight: molarMass });
  } catch {
    return { error: "unit_unknown" };
  }
  if (r.status === "succeeded" && r.toVal !== null && Number.isFinite(r.toVal)) {
    return { factor: r.toVal };
  }
  return { error: r.code === "unknown-unit" ? "unit_unknown" : "not_convertible" };
}

function conversor(m: Marker, impressa: string): { fn: Linear; unit: string } | ConvertError {
  if (impressa.trim() === "" && m.canonical_unit !== "1") return { error: "unit_unknown" };
  let u = normalizeUnit(impressa);
  // Em enzimas, "UI/L" e "U/L" são a mesma coisa; em hormonas, "U" solto é "UI".
  if (/^[kmu]?U\//.test(m.canonical_unit)) u = u.replace("[IU]", "U");
  else if (m.canonical_unit.includes("[IU]")) u = u.replace(/^([kmu]?)U(?=\/)/, "$1[IU]");
  if (!isValidUcum(u)) return { error: "unit_unknown" };
  const unit = m.display_unit;
  if (u === m.canonical_unit) return { fn: (v) => v, unit };

  // O UCUM trata todas as unidades adimensionais como equivalentes ("1" -> mmol/mol, "%"):
  // com canónica "1" ou "%" só se aceita o que está expressamente previsto.
  const adimensional = u === "1" || u === "L/L";
  if (m.canonical_unit === "1") return { error: "not_convertible" };
  if (m.canonical_unit === "%" && adimensional) {
    return m.fraction ? { fn: (v) => limpar(v * 100), unit } : { error: "not_convertible" };
  }

  // Fórmulas e fatores do dicionário primeiro: a dimensão sozinha engana (mmol/mol vs %).
  for (const s of m.special ?? []) {
    if (s.from && !s.from.includes(u)) continue;
    const f = fatorUcum(u, s.unit, m.molar_mass);
    if ("error" in f) continue;
    return { fn: (v) => limpar(v * f.factor * s.scale + s.offset), unit };
  }
  // Frações molares (mmol/mol) nunca são concentrações nem percentagens.
  if (/mol\/mol$/.test(u) || m.canonical_unit === "%") return { error: "not_convertible" };

  const f = fatorUcum(u, m.canonical_unit, m.molar_mass);
  if ("error" in f) return f;
  return { fn: (v) => limpar(v * f.factor), unit };
}

function marcador(key: string): Marker {
  const m = getMarker(key);
  if (!m) throw new Error(`Marcador desconhecido: ${key}`);
  return m;
}

/** Converte um valor impresso para a unidade canónica do marcador (a de apresentação). */
export function convertMarker(key: string, value: number, unitPrinted: string): ConvertResult {
  const m = marcador(key);
  const c = conversor(m, unitPrinted);
  if ("error" in c) return c;
  if (!Number.isFinite(value)) return { error: "not_convertible" };
  return { value: c.fn(value), unit: c.unit };
}

/** Converte os limites de referência com o mesmo fator (ou a mesma fórmula) do valor. */
export function convertReference(
  key: string,
  reference: Reference,
  unitPrinted: string,
): ConvertReferenceResult {
  const m = marcador(key);
  const c = conversor(m, unitPrinted);
  if ("error" in c) return c;
  const aplicar = (v: number | null): number | null => (v === null ? null : c.fn(v));
  return { low: aplicar(reference.low), high: aplicar(reference.high), unit: c.unit };
}
