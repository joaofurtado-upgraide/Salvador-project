// LLM falso para testes: devolve o que lhe pedirem e regista os pedidos.
import {
  LlmError,
  type LlmClient,
  type LlmExtractRequest,
  type LlmExtractResult,
} from "./client.js";

export type FakeReply = unknown | LlmError | ((req: LlmExtractRequest<unknown>) => unknown);

export class FakeLlmClient implements LlmClient {
  readonly requests: LlmExtractRequest<unknown>[] = [];
  private readonly replies: FakeReply[];

  /** Cada chamada consome a próxima resposta; a última repete-se. */
  constructor(...replies: FakeReply[]) {
    this.replies = replies;
  }

  extract<T>(req: LlmExtractRequest<T>): Promise<LlmExtractResult<T>> {
    this.requests.push(req as LlmExtractRequest<unknown>);
    const r = this.replies.length > 1 ? this.replies.shift() : this.replies[0];
    if (r instanceof LlmError) return Promise.reject(r);
    const valor = typeof r === "function" ? (r as (q: unknown) => unknown)(req) : r;
    const p = req.schema.safeParse(valor);
    if (!p.success) return Promise.reject(new LlmError("llm_parse_failed"));
    return Promise.resolve({
      output: p.data,
      model: req.model,
      usage: { input_tokens: 1000, output_tokens: 500 },
    });
  }
}
