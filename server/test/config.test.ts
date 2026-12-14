import { describe, expect, it } from "vitest";
import { loadConfig } from "../src/config.js";

describe("loadConfig", () => {
  it("aplica as omissões", () => {
    const config = loadConfig({});
    expect(config).toEqual({ NODE_ENV: "development", PORT: 3000, LOG_LEVEL: "info" });
  });

  it("aceita valores válidos", () => {
    const config = loadConfig({ NODE_ENV: "staging", PORT: "8080", LOG_LEVEL: "debug" });
    expect(config).toEqual({ NODE_ENV: "staging", PORT: 8080, LOG_LEVEL: "debug" });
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
});
