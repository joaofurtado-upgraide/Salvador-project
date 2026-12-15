// Análises: último valor, evolução e cor face à referência do laboratório (nunca "ótimos").
import { NOMES_MARCADORES } from "./nomes-marcadores.js";

export function nomeMarcador(chave) {
  if (NOMES_MARCADORES[chave]) return NOMES_MARCADORES[chave];
  const t = String(chave).replace(/_/g, " ");
  return t.charAt(0).toUpperCase() + t.slice(1);
}

/** Valor tal como o laboratório o deu: o valor e a referência estão na mesma unidade (a original). */
function valorOriginal(l) {
  if (l.value === null || l.value === undefined) return null;
  return { valor: l.value, unidade: l.unit ?? "" };
}

/**
 * Histórico por marcador (da vista `history`), por ordem de data, com a variação do último
 * valor face ao anterior (na mesma unidade original).
 */
export function evolucaoPorMarcador(linhasHistorico) {
  const porMarcador = new Map();
  for (const l of linhasHistorico) {
    if (!porMarcador.has(l.marker)) porMarcador.set(l.marker, []);
    porMarcador.get(l.marker).push(l);
  }
  const resultado = new Map();
  for (const [marker, linhas] of porMarcador) {
    linhas.sort((a, b) => a.collected_on.localeCompare(b.collected_on));
    const pontos = [];
    for (const l of linhas) {
      const c = valorOriginal(l);
      if (c) {
        pontos.push({
          collected_on: l.collected_on,
          valor: c.valor,
          unidade: c.unidade,
          ref_status: l.ref_status,
          ref_low: l.ref_low,
          ref_high: l.ref_high,
          lab: l.lab,
          original: l,
        });
      }
    }
    // Só se desenham (e comparam) os pontos na unidade do último: valor e referência originais.
    const unidade = pontos.at(-1)?.unidade;
    const mesmos = pontos.filter((p) => p.unidade === unidade);
    resultado.set(marker, {
      pontos: mesmos,
      outrasUnidades: pontos.length - mesmos.length,
      ...variacaoUltimo(mesmos),
    });
  }
  return resultado;
}

/** A variação em % vem do servidor (variation_pct do último valor, face ao anterior na mesma unidade). */
function variacaoUltimo(pontos) {
  if (pontos.length < 2) return { anterior: null, variacaoPct: null };
  const ultimo = pontos[pontos.length - 1];
  const anterior = pontos[pontos.length - 2];
  if (ultimo.unidade !== anterior.unidade) return { anterior, variacaoPct: null };
  return { anterior, variacaoPct: ultimo.original?.variation_pct ?? null };
}

/** Ordem da lista: fora da referência primeiro, depois por nome. */
export function ordenarMarcadores(linhas) {
  const peso = (l) => (l.ref_status === "high" || l.ref_status === "low" ? 0 : 1);
  return [...linhas].sort(
    (a, b) =>
      peso(a) - peso(b) || nomeMarcador(a.marker).localeCompare(nomeMarcador(b.marker), "pt"),
  );
}
