import { describe, expect, it } from "vitest";
import { loadConfig } from "../../src/config.js";
import { allowedHostnames } from "../../src/http/app.js";
import { assertServiceConfig } from "../../src/http/startup.js";
import { novaChave, novoTokenAtalhos } from "../helpers/mcp.js";

const { sha256 } = novaChave();
const atalhos = novoTokenAtalhos().sha256;
const cfg = (env: Record<string, string>) =>
  loadConfig({ MCP_API_KEY_SHA256: sha256, SHORTCUTS_TOKEN_SHA256: atalhos, ...env });

describe("assertServiceConfig", () => {
  it("em development/test aceita sem PUBLIC_HOSTNAMES", () => {
    expect(() => assertServiceConfig(cfg({ NODE_ENV: "development" }))).not.toThrow();
    expect(() => assertServiceConfig(cfg({ NODE_ENV: "test" }))).not.toThrow();
  });

  it("em staging/production recusa PUBLIC_HOSTNAMES vazio ou em branco, a nomear a variável", () => {
    for (const NODE_ENV of ["staging", "production"]) {
      expect(() => assertServiceConfig(cfg({ NODE_ENV }))).toThrow(/PUBLIC_HOSTNAMES/);
      expect(() => assertServiceConfig(cfg({ NODE_ENV, PUBLIC_HOSTNAMES: " , " }))).toThrow(
        /PUBLIC_HOSTNAMES/,
      );
      expect(() =>
        assertServiceConfig(cfg({ NODE_ENV, PUBLIC_HOSTNAMES: "hub.exemplo.pt" })),
      ).not.toThrow();
    }
  });

  it("recusa sem chave e com qualquer hash malformado (gralha na rotação)", () => {
    const base = { NODE_ENV: "development" };
    expect(() => assertServiceConfig(loadConfig(base))).toThrow(/MCP_API_KEY_SHA256/);
    expect(() =>
      assertServiceConfig(loadConfig({ ...base, MCP_API_KEY_SHA256: `${sha256},abc123` })),
    ).toThrow(/MCP_API_KEY_SHA256/);
    expect(() =>
      assertServiceConfig(loadConfig({ ...base, MCP_API_KEY_SHA256: `${sha256}, ${sha256}` })),
    ).not.toThrow();
  });

  it("SHORTCUTS_TOKEN_SHA256: obrigatório em staging/production, opcional mas válido noutros", () => {
    const sem = { MCP_API_KEY_SHA256: sha256 };
    for (const NODE_ENV of ["staging", "production"]) {
      expect(() =>
        assertServiceConfig(loadConfig({ ...sem, NODE_ENV, PUBLIC_HOSTNAMES: "hub.exemplo.pt" })),
      ).toThrow(/SHORTCUTS_TOKEN_SHA256/);
    }
    expect(() =>
      assertServiceConfig(loadConfig({ ...sem, NODE_ENV: "development" })),
    ).not.toThrow();
    expect(() =>
      assertServiceConfig(
        loadConfig({ ...sem, NODE_ENV: "development", SHORTCUTS_TOKEN_SHA256: `${atalhos},abc` }),
      ),
    ).toThrow(/SHORTCUTS_TOKEN_SHA256/);
    expect(() =>
      assertServiceConfig(
        loadConfig({
          ...sem,
          NODE_ENV: "development",
          SHORTCUTS_TOKEN_SHA256: `${atalhos}, ${atalhos}`,
        }),
      ),
    ).not.toThrow();
  });

  it("normaliza os anfitriões para minúsculas e sem espaços", () => {
    const c = cfg({ NODE_ENV: "production", PUBLIC_HOSTNAMES: " Hub.Exemplo.PT , Outro.pt" });
    expect(allowedHostnames(c)).toEqual(["hub.exemplo.pt", "outro.pt"]);
  });
});
