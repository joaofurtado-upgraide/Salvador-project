// Cor dos marcadores: só face à referência do laboratório (ref_status). Não há valores "ótimos"
// automáticos (G5). A cor nunca vai sozinha: cada estado tem sempre um rótulo em texto e um símbolo.

const ESTADOS = {
  low: { classe: "ref-baixo", rotulo: "Abaixo da referência", simbolo: "▼" },
  normal: { classe: "ref-normal", rotulo: "Dentro da referência", simbolo: "●" },
  high: { classe: "ref-alto", rotulo: "Acima da referência", simbolo: "▲" },
  unknown: { classe: "ref-sem", rotulo: "Sem referência", simbolo: "○" },
};

export function estadoReferencia(refStatus) {
  return ESTADOS[refStatus] ?? ESTADOS.unknown;
}

/** Cores do gráfico de um marcador (ids de variáveis CSS, resolvidos no ecrã). */
export function varCorReferencia(refStatus) {
  return `--${estadoReferencia(refStatus).classe}`;
}

export const ESTADOS_TOMA = {
  taken: { rotulo: "Tomou", simbolo: "✓", classe: "toma-sim" },
  not_taken: { rotulo: "Não tomou", simbolo: "✗", classe: "toma-nao" },
  no_answer: { rotulo: "Sem resposta", simbolo: "·", classe: "toma-sem" },
};

export function estadoToma(status) {
  return ESTADOS_TOMA[status] ?? ESTADOS_TOMA.no_answer;
}
