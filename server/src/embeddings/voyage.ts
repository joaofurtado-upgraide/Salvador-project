// Driver Voyage: API REST de embeddings da Voyage AI (POST /v1/embeddings). Só entra se o Salvador
// aceitar um segundo fornecedor a receber texto dos documentos (ADR 0005).
import { EmbeddingsError, type EmbedKind, type Embedder } from "./embedder.js";

export const VOYAGE_URL = "https://api.voyageai.com/v1/embeddings";
export const DEFAULT_VOYAGE_MODEL = "voyage-4";
export const VOYAGE_MAX_BATCH = 128;
const TIMEOUT_MS = 30_000;
const RETRY_DELAY_MS = 500;

export interface VoyageOptions {
  apiKey: string;
  model?: string;
  /** Só para testes (servidor HTTP falso local). */
  url?: string;
  timeoutMs?: number;
  retryDelayMs?: number;
}

const RETRY_AFTER_MAX_MS = 10_000;

/** Retry-After em segundos, limitado a 10 s; ignora o que não for um número. */
export function parseRetryAfter(valor: string | null): number | undefined {
  if (valor === null || !/^\d+(\.\d+)?$/.test(valor.trim())) return undefined;
  return Math.min(Number(valor) * 1000, RETRY_AFTER_MAX_MS);
}

const dormir = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export class VoyageEmbedder implements Embedder {
  readonly model: string;
  /** voyage-4 devolve 1024 dimensões por omissão. */
  dimensions = 1024;
  private readonly apiKey: string;
  private readonly url: string;
  private readonly timeoutMs: number;
  private readonly retryDelayMs: number;

  constructor(opts: VoyageOptions) {
    this.apiKey = opts.apiKey;
    this.model = opts.model ?? DEFAULT_VOYAGE_MODEL;
    this.url = opts.url ?? VOYAGE_URL;
    this.timeoutMs = opts.timeoutMs ?? TIMEOUT_MS;
    this.retryDelayMs = opts.retryDelayMs ?? RETRY_DELAY_MS;
  }

  async embed(texts: string[], kind: EmbedKind): Promise<number[][]> {
    const saida: number[][] = [];
    for (let i = 0; i < texts.length; i += VOYAGE_MAX_BATCH) {
      const lote = texts.slice(i, i + VOYAGE_MAX_BATCH);
      const vetores = await this.pedirComRetry(lote, kind);
      if (vetores.length !== lote.length) throw new EmbeddingsError("embeddings_bad_response");
      saida.push(...vetores);
    }
    const primeiro = saida[0];
    if (primeiro) this.dimensions = primeiro.length;
    return saida;
  }

  /** Uma tentativa extra em 429 e 5xx (e em falhas de rede/timeout). */
  private async pedirComRetry(input: string[], kind: EmbedKind): Promise<number[][]> {
    try {
      return await this.pedir(input, kind);
    } catch (e) {
      if (!(e instanceof EmbeddingsError) || !reTentavel(e)) throw e;
      await dormir(e.retryAfterMs ?? this.retryDelayMs);
      return this.pedir(input, kind);
    }
  }

  private async pedir(input: string[], kind: EmbedKind): Promise<number[][]> {
    let resposta: Response;
    try {
      resposta = await fetch(this.url, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${this.apiKey}` },
        body: JSON.stringify({ input, model: this.model, input_type: kind }),
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch (e) {
      const timeout = e instanceof Error && (e.name === "TimeoutError" || e.name === "AbortError");
      throw new EmbeddingsError(timeout ? "embeddings_timeout" : "embeddings_api_error");
    }
    if (!resposta.ok) {
      await resposta.body?.cancel().catch(() => undefined);
      const s = resposta.status;
      if (s === 429) {
        throw new EmbeddingsError(
          "embeddings_api_error",
          parseRetryAfter(resposta.headers.get("retry-after")),
        );
      }
      if (s >= 500) throw new EmbeddingsError("embeddings_api_error");
      throw new EmbeddingsError(
        s === 401 || s === 403 ? "embeddings_auth" : "embeddings_bad_request",
      );
    }
    let corpo: unknown;
    try {
      corpo = await resposta.json();
    } catch {
      throw new EmbeddingsError("embeddings_bad_response");
    }
    const data = (corpo as { data?: unknown } | null)?.data;
    if (!Array.isArray(data)) throw new EmbeddingsError("embeddings_bad_response");
    const vetores = data.map((d) => (d as { embedding?: unknown } | null)?.embedding);
    if (
      !vetores.every(
        (v): v is number[] => Array.isArray(v) && v.every((x) => typeof x === "number"),
      )
    ) {
      throw new EmbeddingsError("embeddings_bad_response");
    }
    return vetores;
  }
}

/** Erros de API (429/5xx), de rede e timeouts repetem-se; um 4xx (chave, pedido) não. */
function reTentavel(e: EmbeddingsError): boolean {
  return e.code === "embeddings_api_error" || e.code === "embeddings_timeout";
}
