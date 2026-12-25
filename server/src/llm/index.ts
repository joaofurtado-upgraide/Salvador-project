import type { Config } from "../config.js";
import { AnthropicLlmClient } from "./anthropic.js";
import type { LlmClient } from "./client.js";

/** Cliente real, ou undefined se não houver ANTHROPIC_API_KEY (a leitura fica "não configurada"). */
export function createLlmClient(config: Config): LlmClient | undefined {
  return config.ANTHROPIC_API_KEY ? new AnthropicLlmClient(config.ANTHROPIC_API_KEY) : undefined;
}

export const DEFAULT_READ_MODEL = "claude-opus-5-5";

/** Modelo da leitura de documentos (LLM_MODEL_READ, por omissão claude-opus-5-5). */
export function readModel(config: Config): string {
  return config.LLM_MODEL_READ ?? DEFAULT_READ_MODEL;
}

/** Modelo da frase do dia (LLM_MODEL_INSIGHT, por omissão claude-opus-5-5). */
export function insightModel(config: Config): string {
  return config.LLM_MODEL_INSIGHT ?? DEFAULT_READ_MODEL;
}
