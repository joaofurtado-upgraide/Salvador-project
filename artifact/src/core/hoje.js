// Ecrã Hoje: como apresentar a frase do dia e os cartões.
import { rotuloDia } from "./datas.js";

/**
 * Estado da frase do dia para mostrar. A frase é uma interpretação da AI (derivados), nunca
 * um facto; quando a de hoje ainda não chegou, mostra-se a mais recente com o seu dia.
 */
export function vistaFrase(insight, hoje, dia) {
  if (!insight || insight.status === "none" || !insight.sentence) {
    return {
      estado: insight?.status === "pending" ? "pending" : "none",
      texto: null,
      etiqueta: "Ainda não há frase do dia.",
    };
  }
  const quando = rotuloDia(dia(insight.day), dia(hoje));
  if (insight.status === "pending") {
    return {
      estado: "pending",
      texto: insight.sentence,
      etiqueta: `Frase de ${quando}. A de hoje chega com os dados da noite.`,
    };
  }
  return { estado: "ready", texto: insight.sentence, etiqueta: `Frase do dia · ${quando}` };
}

/** Quando o valor de um cartão não é de hoje, diz de que dia é. */
export function notaDiaDoValor(valueDay, hoje, dia) {
  if (!valueDay || valueDay === hoje) return "";
  return `Valor de ${rotuloDia(dia(valueDay), dia(hoje))}`;
}

/** Frase própria de uma métrica (do per_metric da frase do dia), se existir. */
export function fraseDaMetrica(insight, chave) {
  const v = insight?.per_metric?.[chave];
  if (typeof v === "string" && v) return v;
  if (v && typeof v === "object" && typeof v.sentence === "string") return v.sentence;
  return null;
}
