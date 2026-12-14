import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { buildKeyOutput, parseKind } from "../src/mcp/key-new.js";

describe("key:new", () => {
  it("por omissão gera uma chave hh_mcp_ e o hash para MCP_API_KEY_SHA256", () => {
    const { key, sha256, variable } = buildKeyOutput(parseKind([]));
    expect(key).toMatch(/^hh_mcp_[A-Za-z0-9_-]{43}$/);
    expect(variable).toBe("MCP_API_KEY_SHA256");
    expect(sha256).toBe(createHash("sha256").update(key).digest("hex"));
  });

  it("--kind shortcuts gera hh_sc_ para SHORTCUTS_TOKEN_SHA256", () => {
    const { key, sha256, variable } = buildKeyOutput(parseKind(["--kind", "shortcuts"]));
    expect(key).toMatch(/^hh_sc_[A-Za-z0-9_-]{43}$/);
    expect(variable).toBe("SHORTCUTS_TOKEN_SHA256");
    expect(sha256).toBe(createHash("sha256").update(key).digest("hex"));
  });

  it("aceita --kind=mcp e recusa tipos desconhecidos", () => {
    expect(parseKind(["--kind=mcp"])).toBe("mcp");
    expect(() => parseKind(["--kind", "outro"])).toThrow(/mcp|shortcuts/);
    expect(() => parseKind(["--kind"])).toThrow();
  });
});
