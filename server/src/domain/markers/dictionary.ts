// Dicionário de marcadores: chaves canónicas, nomes, sinónimos e unidade canónica.
// Os dados estão em dictionary.json (e, copiados, na migração 0010). As chaves são as do
// gerador de dados (server/src/seed/labs.ts), que já estão guardadas em factos.lab_marker.

import { z } from "zod";
import raw from "./dictionary.json" with { type: "json" };

const SpecialSchema = z.object({
  /** Unidade UCUM em que o valor impresso tem de se poder exprimir antes do fator. */
  unit: z.string().min(1),
  /** Se existir, só estas unidades impressas (já normalizadas) usam esta entrada. */
  from: z.array(z.string().min(1)).optional(),
  scale: z.number().positive(),
  offset: z.number().default(0),
});

const MarkerSchema = z.object({
  key: z.string().regex(/^[a-z][a-z0-9_]*$/),
  name_pt: z.string().min(1),
  synonyms: z.array(z.string().min(1)),
  /** Unidade UCUM em que o valor fica guardado. */
  canonical_unit: z.string().min(1),
  /** A mesma unidade como se escreve (e como já está em factos.lab_marker). */
  display_unit: z.string().min(1),
  molar_mass: z.number().positive().nullable(),
  loinc: z.string().nullable(),
  plausible_low: z.number(),
  plausible_high: z.number(),
  /** Conversões que a dimensão não resolve (HbA1c, UI de vitaminas, mEq/L): valor * scale + offset. */
  special: z.array(SpecialSchema).optional(),
  /** Aceita frações adimensionais ("1", "L/L") como percentagem (x100). Só para canónica "%". */
  fraction: z.boolean().optional(),
});

export type Marker = z.infer<typeof MarkerSchema>;

export const MARKERS: readonly Marker[] = z.array(MarkerSchema).parse(raw);

const PORCHAVE = new Map(MARKERS.map((m) => [m.key, m]));

/** Minúsculas, sem acentos, sem pontuação: "PCR ultrassensível" e "pcr-ultrassensivel" coincidem. */
export function normalizeName(nome: string): string {
  return nome
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

const PORNOME = new Map<string, Marker>();
for (const m of MARKERS) {
  for (const nome of [m.key.replaceAll("_", " "), m.name_pt, ...m.synonyms]) {
    PORNOME.set(normalizeName(nome), m);
  }
}

export function getMarker(key: string): Marker | undefined {
  return PORCHAVE.get(key);
}

/** Procura por chave, nome ou sinónimo (sem acentos nem maiúsculas). Sem correspondência exata, undefined. */
export function findMarker(nome: string): Marker | undefined {
  return PORCHAVE.get(nome) ?? PORNOME.get(normalizeName(nome));
}
