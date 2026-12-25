// Interface do LLM: toda a chamada à API da Anthropic passa por aqui (implementação real em
// anthropic.ts, falsa em fake.ts). Nenhum teste da suite normal chama a API real.
import type { z } from "zod";

export type LlmPart =
  | { type: "pdf"; base64: string }
  | { type: "image"; mediaType: "image/jpeg" | "image/png" | "image/webp"; base64: string };

export interface LlmExtractRequest<T> {
  model: string;
  system: string;
  /** Documento(s) a ler, na ordem; o texto da instrução vem depois. Vazio: só texto. */
  parts: LlmPart[];
  instruction: string;
  schema: z.ZodType<T>;
  maxTokens: number;
  /** Esforço do modelo. Omissão: high (leitura de documentos). */
  effort?: "low" | "medium" | "high";
  /** Limite desta chamada em ms. Omissão: o do cliente (8 min, leitura de documentos). */
  timeoutMs?: number;
}

export interface LlmUsage {
  input_tokens: number;
  output_tokens: number;
}

export interface LlmExtractResult<T> {
  output: T;
  model: string;
  usage: LlmUsage;
}

export type LlmErrorCode =
  | "llm_refusal"
  | "llm_max_tokens"
  | "llm_parse_failed"
  | "llm_api_error"
  | "llm_timeout"
  | "llm_rate_limited";

/** Erro do LLM com código estável; a mensagem nunca traz conteúdo de documentos. */
export class LlmError extends Error {
  readonly code: LlmErrorCode;
  constructor(code: LlmErrorCode, options?: ErrorOptions) {
    super(code, options);
    this.name = "LlmError";
    this.code = code;
  }
}

export interface LlmClient {
  /** Uma chamada com saída estruturada. Lança LlmError em refusal, max_tokens ou falha da API. */
  extract<T>(req: LlmExtractRequest<T>): Promise<LlmExtractResult<T>>;
}
