// Interface dos embeddings: toda a chamada a um modelo de embeddings passa por aqui. Três drivers:
// fake (testes), local (modelo aberto no próprio processo) e voyage (API da Voyage AI).

export type EmbedKind = "document" | "query";

export interface Embedder {
  /** Identificador do modelo, gravado ao lado de cada vetor (derivados.archive_chunk.model). */
  readonly model: string;
  /** Dimensão dos vetores devolvidos. */
  readonly dimensions: number;
  /** Para os resultados da avaliação: modelo, revisão, dtype e versão da biblioteca. */
  readonly info?: Record<string, string>;
  /** Um vetor por texto, na mesma ordem. `kind` escolhe o prefixo ou o input_type do modelo. */
  embed(texts: string[], kind: EmbedKind): Promise<number[][]>;
}

export type EmbeddingsErrorCode =
  | "embeddings_api_error"
  | "embeddings_timeout"
  | "embeddings_auth"
  | "embeddings_bad_request"
  | "embeddings_bad_response";

/** Erro de embeddings: a mensagem só leva um código, nunca texto dos documentos. */
export class EmbeddingsError extends Error {
  constructor(
    readonly code: EmbeddingsErrorCode,
    /** Espera pedida pelo servidor (Retry-After), em ms. */
    readonly retryAfterMs?: number,
  ) {
    super(code);
    this.name = "EmbeddingsError";
  }
}

/** Normaliza para L2 = 1 (devolve o vetor nulo tal e qual). */
export function l2normalize(v: number[]): number[] {
  let soma = 0;
  for (const x of v) soma += x * x;
  const norma = Math.sqrt(soma);
  return norma === 0 ? v : v.map((x) => x / norma);
}
