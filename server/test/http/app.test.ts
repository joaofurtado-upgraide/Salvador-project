import { signDossierToken } from "../../src/domain/dossier/link.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { loadConfig } from "../../src/config.js";
import type { Db } from "../../src/db/db.js";
import { createApp } from "../../src/http/app.js";
import { novaChave, rpc } from "../helpers/mcp.js";

const { key, sha256 } = novaChave();
const config = loadConfig({ NODE_ENV: "test", MCP_API_KEY_SHA256: sha256 });

function dbFalso(ok: boolean): Db {
  return {
    query: async () => {
      if (!ok) throw new Error("sem base de dados");
      return { rows: [{ "?column?": 1 }], rowCount: 1 } as never;
    },
    transaction: async () => {
      throw new Error("não usado");
    },
  };
}

const app = createApp({ config, db: dbFalso(true) });

describe("autenticação em POST /mcp", () => {
  it("401 sem chave, com chave errada e com esquema errado", async () => {
    const semChave = await rpc(app, null, "tools/list");
    expect(semChave.status).toBe(401);
    expect(semChave.body).toEqual({ error: "unauthorized" });

    const errada = await rpc(app, "hh_mcp_errada", "tools/list");
    expect(errada.status).toBe(401);

    const res = await app.request("/mcp", {
      method: "POST",
      headers: {
        Host: "localhost",
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
        Authorization: `Basic ${key}`,
      },
      body: "{}",
    });
    expect(res.status).toBe(401);
  });

  it("nenhuma resposta 401 tem WWW-Authenticate com resource_metadata", async () => {
    for (const k of [null, "hh_mcp_errada"]) {
      const r = await rpc(app, k, "tools/list");
      expect(r.status).toBe(401);
      expect(r.headers.get("www-authenticate") ?? "").not.toContain("resource_metadata");
    }
  });

  it("200 com a chave certa", async () => {
    const r = await rpc(app, key, "tools/list");
    expect(r.status).toBe(200);
  });

  it("429 depois de mais de 20 falhas do mesmo IP, sem afetar outros IPs", async () => {
    const a = createApp({ config, db: dbFalso(true) });
    const pedir = (ip: string, k: string) =>
      a.request("/mcp", {
        method: "POST",
        headers: {
          Host: "localhost",
          "Content-Type": "application/json",
          Accept: "application/json, text/event-stream",
          Authorization: `Bearer ${k}`,
          // A Railway acrescenta o IP real ao fim; o que vem antes pode ser forjado pelo cliente.
          "x-forwarded-for": `1.2.3.${Math.floor(Math.random() * 250)}, ${ip}`,
        },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
      });
    for (let i = 0; i < 20; i++) expect((await pedir("9.9.9.9", "errada")).status).toBe(401);
    expect((await pedir("9.9.9.9", "errada")).status).toBe(429);
    expect((await pedir("9.9.9.9", "errada")).status).toBe(429);
    // Uma chave válida nunca é bloqueada: só as falhas contam.
    expect((await pedir("9.9.9.9", key)).status).toBe(200);
    expect((await pedir("8.8.8.8", key)).status).toBe(200);
  });

  it("chaves válidas em massa não esgotam o limite de falhas", async () => {
    const a = createApp({ config, db: dbFalso(true) });
    const pedir = (k: string) =>
      a.request("/mcp", {
        method: "POST",
        headers: {
          Host: "localhost",
          "Content-Type": "application/json",
          Accept: "application/json, text/event-stream",
          Authorization: `Bearer ${k}`,
          "x-forwarded-for": "7.7.7.7",
        },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
      });
    for (let i = 0; i < 30; i++) expect((await pedir(key)).status).toBe(200);
    expect((await pedir("errada")).status).toBe(401);
  });
});

describe("rotas", () => {
  it("405 em GET e DELETE /mcp", async () => {
    expect(
      (await app.request("/mcp", { method: "GET", headers: { Host: "localhost" } })).status,
    ).toBe(405);
    expect(
      (await app.request("/mcp", { method: "DELETE", headers: { Host: "localhost" } })).status,
    ).toBe(405);
  });

  it("404 em /.well-known/oauth-*", async () => {
    for (const p of [
      "/.well-known/oauth-protected-resource",
      "/.well-known/oauth-protected-resource/mcp",
      "/.well-known/oauth-authorization-server",
      "/.well-known/oauth-whatever",
    ]) {
      expect((await app.request(p)).status).toBe(404);
    }
  });

  it("GET /health 200 com a base de dados a responder, 503 sem ela", async () => {
    const ok = await app.request("/health");
    expect(ok.status).toBe(200);
    expect(await ok.json()).toEqual({ ok: true });
    const mau = await createApp({ config, db: dbFalso(false) }).request("/health");
    expect(mau.status).toBe(503);
    expect(await mau.json()).toEqual({ ok: false });
  });
});

describe("PUBLIC_HOSTNAMES (DNS rebinding)", () => {
  const cfg = loadConfig({
    NODE_ENV: "production",
    MCP_API_KEY_SHA256: sha256,
    PUBLIC_HOSTNAMES: "hub.exemplo.pt",
  });
  const a = createApp({ config: cfg, db: dbFalso(true) });
  const pedir = (host: string) =>
    a.request("/mcp", {
      method: "POST",
      headers: {
        Host: host,
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
        Authorization: `Bearer ${key}`,
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
    });

  it("recusa Host fora da lista e aceita o configurado", async () => {
    expect((await pedir("evil.example")).status).toBe(403);
    expect((await pedir("hub.exemplo.pt")).status).toBe(200);
  });

  it("o /health não é afetado (healthcheck da plataforma)", async () => {
    const r = await a.request("/health", { headers: { Host: "healthcheck.railway.app" } });
    expect(r.status).toBe(200);
  });
});

describe("registo de pedidos MCP (mcp.request)", () => {
  beforeEach(() => vi.stubEnv("LOG_LEVEL", "info"));
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  function capturar(): string[] {
    const linhas: string[] = [];
    const escrever = (chunk: string | Uint8Array): boolean => {
      linhas.push(String(chunk));
      return true;
    };
    vi.spyOn(process.stdout, "write").mockImplementation(escrever);
    vi.spyOn(process.stderr, "write").mockImplementation(escrever);
    return linhas;
  }

  const enviar = (corpo: string, extra: Record<string, string> = {}, auth: string | null = key) =>
    app.request("/mcp", {
      method: "POST",
      headers: {
        Host: "localhost",
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
        ...(auth ? { Authorization: `Bearer ${auth}` } : {}),
        ...extra,
      },
      body: corpo,
    });

  const pedidos = (linhas: string[]) =>
    linhas
      .map((l) => JSON.parse(l) as Record<string, unknown>)
      .filter((l) => l["event"] === "mcp.request");

  it("regista o método e a versão do protocolo, nunca os parâmetros", async () => {
    const linhas = capturar();
    await enviar(
      JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: { name: "add_measurement", arguments: { values: { systolic_mmhg: 143 } } },
      }),
      { "mcp-protocol-version": "2025-06-18" },
    );
    const [p] = pedidos(linhas);
    expect(p).toMatchObject({ method: "tools/call", era: "2025-06-18" });
    expect(linhas.join("")).not.toContain("systolic");
  });

  it("método fora do padrão ou corpo inválido dá 'invalid'; lote regista contagem e o primeiro", async () => {
    const linhas = capturar();
    await enviar(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "x; DROP 140/80" }));
    await enviar("isto não é json 140/80");
    await enviar(
      JSON.stringify([
        { jsonrpc: "2.0", id: 1, method: "server/discover" },
        { jsonrpc: "2.0", id: 2, method: "tools/list" },
      ]),
      { "mcp-protocol-version": "x y z" },
    );
    const ps = pedidos(linhas);
    expect(ps[0]).toMatchObject({ method: "invalid" });
    expect(ps[1]).toMatchObject({ method: "invalid" });
    expect(ps[2]).toMatchObject({ method: "server/discover", count: 2, era: "invalid" });
    expect(linhas.join("")).not.toContain("140/80");
  });

  it("pedidos sem credencial não são registados como mcp.request", async () => {
    const linhas = capturar();
    await enviar(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }), {}, null);
    expect(pedidos(linhas)).toHaveLength(0);
  });
});

describe("app.onError (QR3)", () => {
  afterEach(() => vi.restoreAllMocks());

  it("devolve 500 {error:'internal'} e regista só o código, sem a mensagem nem console", async () => {
    const saida: string[] = [];
    vi.spyOn(process.stderr, "write").mockImplementation((c) => (saida.push(String(c)), true));
    vi.spyOn(process.stdout, "write").mockImplementation((c) => (saida.push(String(c)), true));
    const consola = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const a = createApp({ config, db: dbFalso(true) });
    a.get("/boom", () => {
      throw Object.assign(new Error('valor "140/80" viola a restrição'), { code: "23514" });
    });
    const r = await a.request("/boom");
    expect(r.status).toBe(500);
    expect(await r.json()).toEqual({ error: "internal" });
    const texto = saida.join("");
    expect(texto).toContain("23514");
    expect(texto).not.toContain("140/80");
    expect(consola).not.toHaveBeenCalled();
  });

  it("não regista o token da ligação do dossiê no path", async () => {
    const saida: string[] = [];
    vi.spyOn(process.stderr, "write").mockImplementation((c) => (saida.push(String(c)), true));
    vi.spyOn(process.stdout, "write").mockImplementation((c) => (saida.push(String(c)), true));
    const chave = "k".repeat(40);
    const cfg = loadConfig({
      NODE_ENV: "test",
      MCP_API_KEY_SHA256: sha256,
      DOSSIER_LINK_KEY: chave,
    });
    const a = createApp({ config: cfg, db: dbFalso(false) });
    const { token } = signDossierToken(chave, "11111111-1111-4111-8111-111111111111", new Date());
    const r = await a.request(`/v1/dossier/${token}`);
    expect(r.status).toBe(500);
    const texto = saida.join("");
    expect(texto).toContain("/v1/dossier/:token");
    expect(texto).not.toContain(token);
    expect(texto).not.toContain("11111111-1111");
  });
});
