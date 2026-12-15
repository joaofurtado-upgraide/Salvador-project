// Navegação por hash simples (`#hoje`, `#metrica-hrv`…): nunca `#/caminho` nem query string.

export const ECRAS = [
  { id: "hoje", rotulo: "Hoje" },
  { id: "metrica", rotulo: "Métrica" },
  { id: "analises", rotulo: "Análises" },
  { id: "suplementos", rotulo: "Suplementos" },
  { id: "documentos", rotulo: "Documentos" },
];

export const METRICA_POR_OMISSAO = "hrv";

/** Lê o hash. Devolve `null` se não for uma rota conhecida. */
export function lerRota(hash) {
  const nome = String(hash ?? "").replace(/^#/, "");
  if (nome === "metrica") return { ecra: "metrica", metrica: METRICA_POR_OMISSAO };
  const m = /^metrica-([a-z0-9_]+)$/.exec(nome);
  if (m) return { ecra: "metrica", metrica: m[1] };
  if (ECRAS.some((e) => e.id === nome)) return { ecra: nome };
  return null;
}

export function hashDe(ecra, metrica) {
  return ecra === "metrica" ? `#metrica-${metrica ?? METRICA_POR_OMISSAO}` : `#${ecra}`;
}
