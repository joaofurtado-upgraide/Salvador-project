import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  createFailureLimiter,
  createTokenRateLimiter,
  parseKeyHashes,
  verifyBearerToken,
  verifyMcpCredential,
} from "../../src/http/auth.js";
import { novaChave } from "../helpers/mcp.js";

const sha = (s: string) => createHash("sha256").update(s).digest("hex");

describe("verifyMcpCredential", () => {
  const { key, sha256 } = novaChave();
  const config = { MCP_API_KEY_SHA256: sha256 };

  it("aceita Bearer com a chave certa", () => {
    expect(verifyMcpCredential(`Bearer ${key}`, config)).toBe(true);
  });

  it("recusa sem cabeçalho, esquema errado, chave errada e chave vazia", () => {
    expect(verifyMcpCredential(undefined, config)).toBe(false);
    expect(verifyMcpCredential(null, config)).toBe(false);
    expect(verifyMcpCredential("", config)).toBe(false);
    expect(verifyMcpCredential(`Basic ${key}`, config)).toBe(false);
    expect(verifyMcpCredential(key, config)).toBe(false);
    expect(verifyMcpCredential("Bearer outra-chave", config)).toBe(false);
    expect(verifyMcpCredential("Bearer ", config)).toBe(false);
  });

  it("aceita qualquer um de dois hashes (rotação)", () => {
    const outra = novaChave();
    const dois = { MCP_API_KEY_SHA256: `${sha256}, ${outra.sha256}` };
    expect(verifyMcpCredential(`Bearer ${key}`, dois)).toBe(true);
    expect(verifyMcpCredential(`Bearer ${outra.key}`, dois)).toBe(true);
    expect(verifyMcpCredential("Bearer xpto", dois)).toBe(false);
  });

  it("sem hashes configurados recusa tudo", () => {
    expect(verifyMcpCredential(`Bearer ${key}`, {})).toBe(false);
    expect(verifyMcpCredential("Bearer ", { MCP_API_KEY_SHA256: sha("") })).toBe(false);
  });
});

describe("createFailureLimiter", () => {
  it("bloqueia ao passar de 20 falhas por minuto e liberta depois da janela", () => {
    let agora = 1_000_000;
    const l = createFailureLimiter({ now: () => agora });
    for (let i = 0; i < 20; i++) {
      l.recordFailure("1.2.3.4");
      expect(l.isBlocked("1.2.3.4")).toBe(false);
    }
    l.recordFailure("1.2.3.4");
    expect(l.isBlocked("1.2.3.4")).toBe(true);
    expect(l.isBlocked("5.6.7.8")).toBe(false);
    agora += 60_001;
    expect(l.isBlocked("1.2.3.4")).toBe(false);
  });
});

describe("verifyBearerToken (função única)", () => {
  const { key, sha256 } = novaChave();
  it("recebe a lista de hashes; vale para qualquer tipo de chave", () => {
    const hashes = parseKeyHashes(sha256);
    expect(verifyBearerToken(`Bearer ${key}`, hashes)).toBe(true);
    expect(verifyBearerToken("Bearer outra", hashes)).toBe(false);
    expect(verifyBearerToken(`Bearer ${key}`, [])).toBe(false);
    expect(verifyBearerToken(undefined, hashes)).toBe(false);
  });
});

describe("createTokenRateLimiter", () => {
  it("120 pedidos por hora por token por omissão; o 121.º é recusado", () => {
    const t = 0;
    const l = createTokenRateLimiter({ now: () => t });
    for (let i = 0; i < 120; i++) expect(l.consume("a").allowed).toBe(true);
    const r = l.consume("a");
    expect(r.allowed).toBe(false);
    expect(r.retryAfterSec).toBeGreaterThan(0);
    expect(l.consume("b").allowed).toBe(true);
  });

  it("janela deslizante: liberta à medida que os pedidos antigos saem", () => {
    let t = 0;
    const l = createTokenRateLimiter({ max: 2, windowMs: 1000, now: () => t });
    expect(l.consume("a").allowed).toBe(true);
    t = 600;
    expect(l.consume("a").allowed).toBe(true);
    expect(l.consume("a").allowed).toBe(false);
    t = 1001;
    expect(l.consume("a").allowed).toBe(true);
    expect(l.consume("a").allowed).toBe(false);
  });

  it("pedidos recusados não prolongam o bloqueio", () => {
    let t = 0;
    const l = createTokenRateLimiter({ max: 1, windowMs: 1000, now: () => t });
    l.consume("a");
    for (t = 100; t < 900; t += 100) expect(l.consume("a").allowed).toBe(false);
    t = 1001;
    expect(l.consume("a").allowed).toBe(true);
  });
});
