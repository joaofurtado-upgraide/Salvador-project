import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { loadConfig } from "../../src/config.js";
import { buildDossier } from "../../src/domain/dossier/build.js";
import { createApp } from "../../src/http/app.js";
import { connectWithRetry, createMigratedDatabase, type TestDatabase } from "../helpers/db.js";
import { AGORA, ctx, openAppDb } from "../helpers/domain.js";
import { novaChave, novoTokenAtalhos } from "../helpers/mcp.js";
import { pdfText } from "../helpers/pdf-text.js";

const KEY = "d".repeat(48);
const mcp = novaChave();
const sc = novoTokenAtalhos();
let tdb: TestDatabase;
let h: ReturnType<typeof openAppDb>;
let agora = AGORA;

const config = (extra: Record<string, string> = {}) =>
  loadConfig({
    NODE_ENV: "test",
    MCP_API_KEY_SHA256: mcp.sha256,
    SHORTCUTS_TOKEN_SHA256: sc.sha256,
    ...extra,
  });
const app = (extra: Record<string, string> = {}) =>
  createApp({ config: config(extra), db: h.db, now: () => agora });

async function novoLink(): Promise<string> {
  const r = await buildDossier(
    h.db,
    { ...ctx, now: agora },
    { linkKey: KEY, baseUrl: "https://hh.example" },
    { from: "2026-06-01", to: "2026-12-14", sections: ["medication"], patient_name: "Nome Capa" },
  );
  return new URL(r.url).pathname;
}

beforeAll(async () => {
  tdb = await createMigratedDatabase();
  h = openAppDb(tdb.appUrl);
});
afterAll(async () => {
  await h.pool.end();
  await tdb.drop();
});

describe("GET /v1/dossier/:token", () => {
  it("devolve o PDF sem o token dos Atalhos (a ligação assinada é a autorização)", async () => {
    agora = AGORA;
    const caminho = await novoLink();
    const res = await app({ DOSSIER_LINK_KEY: KEY }).request(caminho, { method: "GET" });
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("application/pdf");
    expect(res.headers.get("content-disposition")).toMatch(
      /^inline; filename="health-hub-dossier-pt-2026-12-14\.pdf"$/,
    );
    expect(res.headers.get("cache-control")).toBe("no-store");
    const corpo = new Uint8Array(await res.arrayBuffer());
    expect(Buffer.from(corpo.subarray(0, 5)).toString("latin1")).toBe("%PDF-");
    expect(await pdfText(corpo)).toContain("Nome Capa");
  });

  it("404 com ligação adulterada, expirada, lixo ou sem chave configurada", async () => {
    agora = AGORA;
    const caminho = await novoLink();
    const a = app({ DOSSIER_LINK_KEY: KEY });
    const adulterada = caminho.slice(0, -3) + (caminho.endsWith("AAA") ? "BBB" : "AAA");
    for (const c of [adulterada, "/v1/dossier/lixo", "/v1/dossier/a.b.c"]) {
      const res = await a.request(c);
      expect(res.status, c).toBe(404);
      expect(await res.json()).toEqual({ ok: false, error: { code: "not_found" } });
    }
    // Outra chave de assinatura no servidor.
    expect((await app({ DOSSIER_LINK_KEY: "e".repeat(48) }).request(caminho)).status).toBe(404);
    // Sem chave configurada, a rota não existe.
    expect((await app().request(caminho)).status).toBe(404);
    // Passados 15 minutos.
    agora = new Date(AGORA.getTime() + 15 * 60_000);
    expect((await a.request(caminho)).status).toBe(404);
    agora = AGORA;
  });

  it("404 com registo sem dados quando o sha256 gravado não bate com o PDF", async () => {
    agora = AGORA;
    const caminho = await novoLink();
    const a = app({ DOSSIER_LINK_KEY: KEY });
    expect((await a.request(caminho)).status).toBe(200);
    const c = await connectWithRetry(tdb.ownerUrl);
    const avisos: string[] = [];
    const escrita = vi.spyOn(process.stderr, "write").mockImplementation((l) => {
      avisos.push(String(l));
      return true;
    });
    try {
      // Corrompe o PDF gravado sem mexer no hash.
      await c.query(
        "update derivados.dossier set pdf = overlay(pdf placing '\\x58'::bytea from 20 for 1)",
      );
      const res = await a.request(caminho);
      expect(res.status).toBe(404);
      expect(await res.json()).toEqual({ ok: false, error: { code: "not_found" } });
    } finally {
      escrita.mockRestore();
      await c.end();
    }
    const registo = avisos.find((l) => l.includes("dossier.integrity_failed"));
    expect(registo).toBeDefined();
    expect(JSON.parse(registo as string)).toMatchObject({ result: "sha256_mismatch" });
    expect(registo).not.toContain("Nome Capa");
  });

  it("limita as ligações inválidas por IP", async () => {
    agora = AGORA;
    const a = app({ DOSSIER_LINK_KEY: KEY });
    const estados: number[] = [];
    for (let i = 0; i < 22; i++) {
      estados.push(
        (await a.request("/v1/dossier/lixo", { headers: { "x-forwarded-for": "9.9.9.9" } })).status,
      );
    }
    expect(estados.slice(0, 20).every((s) => s === 404)).toBe(true);
    expect(estados.at(-1)).toBe(429);
  });

  it("as outras rotas de /v1 continuam a exigir o token dos Atalhos", async () => {
    const res = await app({ DOSSIER_LINK_KEY: KEY }).request("/v1/ping");
    expect(res.status).toBe(401);
  });
});
