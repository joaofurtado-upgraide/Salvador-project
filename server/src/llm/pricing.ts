// Tabela de preços (USD por milhão de tokens) para calcular o custo de cada chamada (QR12).
import type { Config } from "../config.js";
import type { LlmUsage } from "./client.js";

export interface Price {
  input: number;
  output: number;
}

/** Preços públicos por modelo. Modelo desconhecido: define LLM_PRICE_* ou o custo fica nulo. */
export const MODEL_PRICES: Readonly<Record<string, Price>> = {
  "claude-opus-5-5": { input: 4, output: 20 },
};

/** Preço do modelo: a sobreposição por configuração (as duas variáveis) ganha à tabela. */
export function priceFor(model: string, config?: Partial<Config>): Price | null {
  const input = config?.LLM_PRICE_INPUT_USD_PER_MTOK;
  const output = config?.LLM_PRICE_OUTPUT_USD_PER_MTOK;
  if (input !== undefined && output !== undefined) return { input, output };
  return MODEL_PRICES[model] ?? null;
}

/** Custo em USD, arredondado a 6 casas; null sem preço conhecido. */
export function costUsd(usage: LlmUsage, price: Price | null): number | null {
  if (!price) return null;
  const c = (usage.input_tokens * price.input + usage.output_tokens * price.output) / 1_000_000;
  return Math.round(c * 1e6) / 1e6;
}
