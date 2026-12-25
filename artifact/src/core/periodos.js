// Períodos do gráfico da Métrica. O servidor agrega sozinho (dia, semana…): 1 ano vem agregado.
import { somarDias } from "./datas.js";

export const PERIODOS = [
  { id: "7d", rotulo: "7 dias", dias: 7 },
  { id: "30d", rotulo: "30 dias", dias: 30 },
  { id: "1a", rotulo: "1 ano", dias: 365 },
];

export const PERIODO_POR_OMISSAO = "30d";

export function periodoValido(id) {
  return PERIODOS.some((p) => p.id === id) ? id : PERIODO_POR_OMISSAO;
}

/** Janela [from, to] que acaba em `hoje`, com `dias` dias (hoje incluído). */
export function janela(periodoId, hoje) {
  const p = PERIODOS.find((x) => x.id === periodoId) ?? PERIODOS[1];
  return { from: somarDias(hoje, -(p.dias - 1)), to: hoje };
}
