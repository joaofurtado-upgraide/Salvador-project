/* eslint-disable @typescript-eslint/no-explicit-any */
import type Anthropic from "@anthropic-ai/sdk";
import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { AnthropicLlmClient } from "../../src/llm/anthropic.js";
import { LlmError } from "../../src/llm/client.js";
import { FakeLlmClient } from "../../src/llm/fake.js";

const schema = z.object({ a: z.string() });
const req = {
  model: "claude-opus-5-5",
  system: "sistema",
  parts: [
    { type: "pdf", base64: "UERG" },
    { type: "image", mediaType: "image/jpeg", base64: "SUlJ" },
  ] as const,
  instruction: "lê",
  schema,
  maxTokens: 32000,
};

function cliente(final: unknown | Error) {
  const stream = vi.fn(() => ({
    finalMessage: () => (final instanceof Error ? Promise.reject(final) : Promise.resolve(final)),
  }));
  return { stream, sdk: { messages: { stream } } as unknown as Anthropic };
}

const ok = (over: Record<string, unknown> = {}) => ({
  stop_reason: "end_turn",
  model: "claude-opus-5-5",
  content: [{ type: "text", text: JSON.stringify({ a: "x" }) }],
  usage: { input_tokens: 10, output_tokens: 20 },
  ...over,
});

describe("AnthropicLlmClient", () => {
  it("passa o timeout por pedido ao SDK (e nenhum se não vier)", async () => {
    const a = cliente(ok());
    await new AnthropicLlmClient("k", a.sdk).extract({
      ...req,
      parts: [...req.parts],
      timeoutMs: 90_000,
    });
    expect((a.stream.mock.calls[0] as unknown as [unknown, unknown])[1]).toEqual({
      timeout: 90_000,
    });
    const b = cliente(ok());
    await new AnthropicLlmClient("k", b.sdk).extract({ ...req, parts: [...req.parts] });
    expect((b.stream.mock.calls[0] as unknown as [unknown, unknown])[1]).toBeUndefined();
  });

  it("envia o PDF e as imagens antes do texto, com effort high e formato estruturado", async () => {
    const { stream, sdk } = cliente(ok());
    const r = await new AnthropicLlmClient("k", sdk).extract({ ...req, parts: [...req.parts] });
    expect(r).toEqual({
      output: { a: "x" },
      model: "claude-opus-5-5",
      usage: { input_tokens: 10, output_tokens: 20 },
    });
    const chamada = (stream.mock.calls[0] as unknown as [Record<string, any>])[0];
    expect(chamada["model"]).toBe("claude-opus-5-5");
    expect(chamada["max_tokens"]).toBe(32000);
    expect(chamada["system"]).toBe("sistema");
    expect(chamada["thinking"]).toBeUndefined();
    expect(chamada["output_config"].effort).toBe("high");
    expect(chamada["output_config"].format.type).toBe("json_schema");
    const content = chamada["messages"][0].content;
    expect(content.map((c: { type: string }) => c.type)).toEqual(["document", "image", "text"]);
    expect(content[0].source).toEqual({
      type: "base64",
      media_type: "application/pdf",
      data: "UERG",
    });
    expect(content[1].source).toEqual({ type: "base64", media_type: "image/jpeg", data: "SUlJ" });
  });

  it.each([
    ["refusal", {}, "llm_refusal"],
    ["max_tokens", {}, "llm_max_tokens"],
    ["end_turn", { content: [{ type: "text", text: "isto não é JSON" }] }, "llm_parse_failed"],
    ["end_turn", { content: [{ type: "text", text: '{"a":1}' }] }, "llm_parse_failed"],
    ["end_turn", { content: [] }, "llm_parse_failed"],
    // refusal/max_tokens com texto que não é JSON: o código certo, não "parse failed"
    ["refusal", { content: [{ type: "text", text: "não posso" }] }, "llm_refusal"],
    ["max_tokens", { content: [{ type: "text", text: '{"a":"cort' }] }, "llm_max_tokens"],
  ])("stop_reason %s é erro %s, nunca resultado vazio", async (stop, extra, code) => {
    const { sdk } = cliente(ok({ stop_reason: stop, ...extra }));
    const e = await new AnthropicLlmClient("k", sdk)
      .extract({ ...req, parts: [...req.parts] })
      .catch((x) => x);
    expect(e).toBeInstanceOf(LlmError);
    expect(e.code).toBe(code);
  });

  it("erros da API passam a códigos estáveis, sem a mensagem original", async () => {
    const e429 = Object.assign(new Error("segredo do documento"), { status: 429 });
    const e500 = Object.assign(new Error("segredo do documento"), { status: 500 });
    const a = await new AnthropicLlmClient("k", cliente(e429).sdk)
      .extract({ ...req, parts: [...req.parts] })
      .catch((x) => x);
    const b = await new AnthropicLlmClient("k", cliente(e500).sdk)
      .extract({ ...req, parts: [...req.parts] })
      .catch((x) => x);
    expect(a.code).toBe("llm_rate_limited");
    expect(b.code).toBe("llm_api_error");
    expect(a.message).not.toContain("segredo");
    expect(b.message).not.toContain("segredo");
  });
});

describe("FakeLlmClient", () => {
  it("valida a resposta com o schema e regista os pedidos", async () => {
    const f = new FakeLlmClient({ a: "ok" });
    expect((await f.extract({ ...req, parts: [...req.parts] })).output).toEqual({ a: "ok" });
    expect(f.requests).toHaveLength(1);
    const mau = new FakeLlmClient({ a: 1 });
    await expect(mau.extract({ ...req, parts: [...req.parts] })).rejects.toMatchObject({
      code: "llm_parse_failed",
    });
  });
});
