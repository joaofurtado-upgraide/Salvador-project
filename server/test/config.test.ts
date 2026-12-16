import { describe, expect, it } from "vitest";
import { loadConfig } from "../src/config.js";

describe("loadConfig", () => {
  it("aplica as omissões", () => {
    const config = loadConfig({});
    expect(config).toEqual({
      NODE_ENV: "development",
      PORT: 3000,
      LOG_LEVEL: "info",
      RAG_ENABLED: false,
      EMBEDDINGS_DRIVER: "local",
      EMBEDDINGS_QUERY_TIMEOUT_MS: 2000,
    });
  });

  it("aceita valores válidos", () => {
    const config = loadConfig({ NODE_ENV: "staging", PORT: "8080", LOG_LEVEL: "debug" });
    expect(config).toEqual({
      NODE_ENV: "staging",
      PORT: 8080,
      LOG_LEVEL: "debug",
      RAG_ENABLED: false,
      EMBEDDINGS_DRIVER: "local",
      EMBEDDINGS_QUERY_TIMEOUT_MS: 2000,
    });
  });

  it("devolve um objeto congelado", () => {
    expect(Object.isFrozen(loadConfig({}))).toBe(true);
  });

  it("falha com o nome da variável e sem o valor inválido", () => {
    let mensagem = "";
    try {
      loadConfig({ NODE_ENV: "segredo-xyz", PORT: "abc123" });
    } catch (e) {
      mensagem = (e as Error).message;
    }
    expect(mensagem).toContain("NODE_ENV");
    expect(mensagem).toContain("PORT");
    expect(mensagem).not.toContain("segredo-xyz");
    expect(mensagem).not.toContain("abc123");
  });

  it("rejeita portas fora do intervalo ou não inteiras", () => {
    expect(() => loadConfig({ PORT: "0" })).toThrow(/PORT/);
    expect(() => loadConfig({ PORT: "70000" })).toThrow(/PORT/);
    expect(() => loadConfig({ PORT: "30.5" })).toThrow(/PORT/);
  });

  it("RAG: desligado por omissão, driver local por omissão", () => {
    const c = loadConfig({});
    expect(c.RAG_ENABLED).toBe(false);
    expect(c.EMBEDDINGS_DRIVER).toBe("local");
    expect(loadConfig({ RAG_ENABLED: "true", EMBEDDINGS_DRIVER: "fake" }).RAG_ENABLED).toBe(true);
  });

  it("RAG: driver desconhecido falha no arranque, só com o nome da variável", () => {
    expect(() => loadConfig({ EMBEDDINGS_DRIVER: "openai" })).toThrow(/EMBEDDINGS_DRIVER/);
    expect(() => loadConfig({ EMBEDDINGS_DRIVER: "openai" })).not.toThrow(/openai/);
    expect(() => loadConfig({ RAG_ENABLED: "talvez" })).toThrow(/RAG_ENABLED/);
  });

  it("RAG: driver voyage sem chave falha; com chave passa", () => {
    expect(() => loadConfig({ EMBEDDINGS_DRIVER: "voyage" })).toThrow(/VOYAGE_API_KEY/);
    expect(
      loadConfig({ EMBEDDINGS_DRIVER: "voyage", VOYAGE_API_KEY: "chave-ficticia" })
        .EMBEDDINGS_DRIVER,
    ).toBe("voyage");
  });

  it("tempo limite e limiar de distância dos embeddings", () => {
    const c = loadConfig({ EMBEDDINGS_QUERY_TIMEOUT_MS: "500", EMBEDDINGS_MAX_DISTANCE: "0.2" });
    expect(c.EMBEDDINGS_QUERY_TIMEOUT_MS).toBe(500);
    expect(c.EMBEDDINGS_MAX_DISTANCE).toBe(0.2);
    expect(loadConfig({}).EMBEDDINGS_MAX_DISTANCE).toBeUndefined();
    expect(() => loadConfig({ EMBEDDINGS_QUERY_TIMEOUT_MS: "5" })).toThrow(/TIMEOUT/);
  });
});
