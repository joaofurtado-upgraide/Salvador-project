// Implementação real do LlmClient (@anthropic-ai/sdk). Saída estruturada com output_config.format
// (zod) e effort explícito; refusal e max_tokens são erros, nunca resultado vazio.
import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import {
  LlmError,
  type LlmClient,
  type LlmExtractRequest,
  type LlmExtractResult,
} from "./client.js";

/**
 * Uma leitura demora cerca de um minuto; com transcrição longa, mais. O lease de leitura (15 min)
 * tem de ser maior do que isto. Sem retries dentro do SDK: as repetições são do nosso contador.
 */
const TIMEOUT_MS = 8 * 60 * 1000;

function codigoDe(e: unknown): LlmError {
  if (e instanceof LlmError) return e;
  const status = (e as { status?: unknown }).status;
  if (status === 429) return new LlmError("llm_rate_limited", { cause: e });
  if (e instanceof Anthropic.APIConnectionTimeoutError) {
    return new LlmError("llm_timeout", { cause: e });
  }
  return new LlmError("llm_api_error", { cause: e });
}

export class AnthropicLlmClient implements LlmClient {
  private readonly client: Anthropic;

  constructor(apiKey: string, client?: Anthropic) {
    this.client = client ?? new Anthropic({ apiKey, timeout: TIMEOUT_MS, maxRetries: 0 });
  }

  async extract<T>(req: LlmExtractRequest<T>): Promise<LlmExtractResult<T>> {
    const content: Anthropic.ContentBlockParam[] = [
      ...req.parts.map((p): Anthropic.ContentBlockParam =>
        p.type === "pdf"
          ? {
              type: "document",
              source: { type: "base64", media_type: "application/pdf", data: p.base64 },
            }
          : {
              type: "image",
              source: { type: "base64", media_type: p.mediaType, data: p.base64 },
            },
      ),
      { type: "text", text: req.instruction },
    ];
    try {
      // Streaming: com max_tokens grande a API recusa pedidos longos sem ele. O formato vai como
      // JSON Schema simples (sem auto-parse do SDK) para ver o stop_reason antes de interpretar o texto.
      const formato = zodOutputFormat(req.schema);
      const final = await this.client.messages
        .stream(
          {
            model: req.model,
            max_tokens: req.maxTokens,
            system: req.system,
            messages: [{ role: "user", content }],
            output_config: {
              format: { type: "json_schema", schema: formato.schema },
              effort: req.effort ?? "high",
            },
          },
          req.timeoutMs === undefined ? undefined : { timeout: req.timeoutMs },
        )
        .finalMessage();
      if (final.stop_reason === "refusal") throw new LlmError("llm_refusal");
      if (final.stop_reason === "max_tokens") throw new LlmError("llm_max_tokens");
      const texto = final.content.map((b) => (b.type === "text" ? b.text : "")).join("");
      let json: unknown;
      try {
        json = JSON.parse(texto);
      } catch {
        throw new LlmError("llm_parse_failed");
      }
      const p = req.schema.safeParse(json);
      if (!p.success) throw new LlmError("llm_parse_failed");
      return {
        output: p.data,
        model: final.model,
        usage: {
          input_tokens: final.usage.input_tokens,
          output_tokens: final.usage.output_tokens,
        },
      };
    } catch (e) {
      throw codigoDe(e);
    }
  }
}
