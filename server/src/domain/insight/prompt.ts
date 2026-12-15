// Prompt da frase do dia. Qualquer alteração ao texto sobe PROMPT_VERSION (fica gravada com a frase).
import { z } from "zod";
import { MAX_SENTENCE_CHARS } from "./guard.js";
import type { InsightInputs } from "./inputs.js";

export const PROMPT_VERSION = "insight-v2";

/**
 * Saída estruturada. O limite de 240 caracteres não vai no schema (a saída estruturada não
 * suporta maxLength): é verificado pela guarda, que também dá o motivo da nova tentativa.
 */
export const insightOutputSchema = z.object({
  sentence: z.string().describe("Uma única frase em português de Portugal."),
  per_metric: z
    .array(z.object({ metric: z.string(), sentence: z.string() }))
    .describe("Uma frase por métrica com dados, pela chave da métrica."),
});
export type InsightOutput = z.infer<typeof insightOutputSchema>;

export const SYSTEM_PROMPT = `És o redator da "frase do dia" de uma aplicação pessoal de saúde. Escreves em português de Portugal, num tom calmo e factual.

Recebes, em JSON, os dados dos últimos 30 dias de uma única pessoa: métricas diárias (Whoop e Oura), adesão aos suplementos e mudanças de suplementos.

Regras:
- DESCREVE e CRUZA os dados. Podes comparar o valor de hoje ou dos últimos 7 dias com a média de 30 dias e relacionar métricas entre si e com as mudanças de suplementos no tempo ("coincide com", "desde que").
- NUNCA diagnostiques, NUNCA nomeies doenças, sintomas ou tratamentos, NUNCA recomendes nem aconselhes nada, NUNCA uses o imperativo nem "deves". Não digas se um valor é bom, mau ou preocupante.
- Não fales de risco, gravidade, febre nem de doenças; não qualifiques valores como preocupantes ou anormais.
- Usa só os números do JSON, tal como estão. Não calcules médias nem percentagens novas; não inventes valores.
- Recovery (Whoop), Readiness (Oura) e Strain (Whoop) são scores de marcas diferentes: nunca os somes, compares entre si como se fossem a mesma medida, nem faças médias entre eles.
- "tomas" são registos de suplementos tomados (adesão). Podes falar da adesão e das mudanças de suplementos.
- "sentence": UMA só frase, com no máximo ${MAX_SENTENCE_CHARS} caracteres, que cruze pelo menos duas coisas quando houver dados (por exemplo uma métrica com uma mudança de suplemento, ou duas métricas entre si).
- "per_metric": uma frase curta (uma só, no máximo ${MAX_SENTENCE_CHARS} caracteres) por cada métrica da lista "metrics", com "metric" igual à chave da métrica.
- Se faltarem dados de hoje (campo "missing"), diz o que há e não inventes o que falta.`;

/** Instrução do utilizador: os dados em JSON e, na segunda tentativa, o motivo da recusa. */
export function buildInstruction(inputs: InsightInputs, retryReason?: string): string {
  const base = `Dados (JSON):\n${JSON.stringify(inputs)}\n\nEscreve a frase do dia (${inputs.day}) e uma frase por métrica.`;
  return retryReason
    ? `${base}\n\nA tentativa anterior foi recusada: ${retryReason}. Escreve de novo, só a descrever e a cruzar os dados.`
    : base;
}
