import { describe, expect, it } from "vitest";
import { loadConfig } from "../src/config.js";
import { OperatorError } from "../src/domain/errors.js";

describe("loadConfig", () => {
  it("aplica as omissões", () => {
    const config = loadConfig({});
    expect(config).toEqual({
      NODE_ENV: "development",
      PORT: 3000,
      LOG_LEVEL: "info",
      RAG_ENABLED: false,
      OURA_ENABLED: true,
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
      OURA_ENABLED: true,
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

  it("a configuração inválida é um OperatorError (a CLI mostra a mensagem, só com nomes)", () => {
    expect(() => loadConfig({ PORT: "0", WHOOP_CLIENT_ID: "x" })).toThrow(OperatorError);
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

  describe("ligações às marcas", () => {
    const chave = Buffer.alloc(32, 7).toString("base64");

    it("sem marcas, TOKEN_ENCRYPTION_KEY não é obrigatória e a Oura vem ligada", () => {
      const c = loadConfig({});
      expect(c.TOKEN_ENCRYPTION_KEY).toBeUndefined();
      expect(c.OURA_ENABLED).toBe(true);
      expect(loadConfig({ OURA_ENABLED: "false" }).OURA_ENABLED).toBe(false);
      expect(() => loadConfig({ OURA_ENABLED: "talvez" })).toThrow(/OURA_ENABLED/);
      expect(loadConfig({ OURA_ENABLED: "False" }).OURA_ENABLED).toBe(false);
      expect(loadConfig({ OURA_ENABLED: "0" }).OURA_ENABLED).toBe(false);
      expect(loadConfig({ OURA_ENABLED: " TRUE " }).OURA_ENABLED).toBe(true);
    });

    it("com credenciais de uma marca, exige a chave de encriptação", () => {
      expect(() => loadConfig({ WHOOP_CLIENT_ID: "a", WHOOP_CLIENT_SECRET: "b" })).toThrow(
        /TOKEN_ENCRYPTION_KEY/,
      );
      expect(() => loadConfig({ OURA_CLIENT_ID: "a", OURA_CLIENT_SECRET: "b" })).toThrow(
        /TOKEN_ENCRYPTION_KEY/,
      );
      const c = loadConfig({
        WHOOP_CLIENT_ID: "a",
        WHOOP_CLIENT_SECRET: "b",
        TOKEN_ENCRYPTION_KEY: chave,
      });
      expect(c.WHOOP_CLIENT_ID).toBe("a");
    });

    it("a chave tem de ter 32 bytes em base64, sem mostrar o valor", () => {
      expect(() => loadConfig({ TOKEN_ENCRYPTION_KEY: "curta-demais" })).toThrow(
        /TOKEN_ENCRYPTION_KEY/,
      );
      expect(() => loadConfig({ TOKEN_ENCRYPTION_KEY: "curta-demais" })).not.toThrow(
        /curta-demais/,
      );
    });

    it("id e segredo definem-se em conjunto", () => {
      expect(() => loadConfig({ WHOOP_CLIENT_ID: "a", TOKEN_ENCRYPTION_KEY: chave })).toThrow(
        /WHOOP_CLIENT_SECRET/,
      );
    });

    it("em staging e production os URLs das marcas são https", () => {
      expect(() =>
        loadConfig({ NODE_ENV: "production", WHOOP_TOKEN_URL: "http://x.invalid/t" }),
      ).toThrow(/WHOOP_TOKEN_URL/);
      expect(
        loadConfig({ NODE_ENV: "test", WHOOP_TOKEN_URL: "http://127.0.0.1:1/t" }).WHOOP_TOKEN_URL,
      ).toBe("http://127.0.0.1:1/t");
      expect(() =>
        loadConfig({ NODE_ENV: "staging", WHOOP_API_URL: "http://x.invalid/developer" }),
      ).toThrow(/WHOOP_API_URL/);
      expect(
        loadConfig({ NODE_ENV: "test", WHOOP_API_URL: "http://127.0.0.1:1" }).WHOOP_API_URL,
      ).toBe("http://127.0.0.1:1");
      expect(() =>
        loadConfig({ NODE_ENV: "production", OURA_API_URL: "http://x.invalid" }),
      ).toThrow(/OURA_API_URL/);
      expect(
        loadConfig({ NODE_ENV: "test", OURA_API_URL: "http://127.0.0.1:1" }).OURA_API_URL,
      ).toBe("http://127.0.0.1:1");
    });
  });
});
