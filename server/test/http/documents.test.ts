/* eslint-disable @typescript-eslint/no-explicit-any */
import { pdfComPalavraPasse } from "../helpers/pdf-files.js";
import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { loadConfig } from "../../src/config.js";
import { createApp } from "../../src/http/app.js";
import { MemoryOriginalStore } from "../../src/store/memory.js";
import { MAX_ORIGINAL_BYTES, StoreError } from "../../src/store/original-store.js";
import { createMigratedDatabase, type TestDatabase } from "../helpers/db.js";
import { contar, openAppDb } from "../helpers/domain.js";
import { novaChave, novoTokenAtalhos } from "../helpers/mcp.js";

const mcp = novaChave();
const sc = novoTokenAtalhos();
let tdb: TestDatabase;
let h: ReturnType<typeof openAppDb>;
let app: ReturnType<typeof createApp>;
const store = new MemoryOriginalStore();
const onDocumentStored = vi.fn();

beforeAll(async () => {
  tdb = await createMigratedDatabase();
  h = openAppDb(tdb.appUrl);
  app = createApp({
    config: loadConfig({
      NODE_ENV: "test",
      MCP_API_KEY_SHA256: mcp.sha256,
      SHORTCUTS_TOKEN_SHA256: sc.sha256,
    }),
    db: h.db,
    store,
    onDocumentStored,
    now: () => new Date("2026-12-14T09:00:07Z"),
  });
});
afterAll(async () => {
  await h.pool.end();
  await tdb.drop();
});

const jpeg = (n = 64) => new Blob([Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, ...randomBytes(n)])]);
const pdf = (extra = "") =>
  new Blob([new TextEncoder().encode(`%PDF-1.7\n${randomUUID()}\ntrailer\n<< ${extra}>>\n%%EOF`)]);

async function enviar(
  form: FormData | undefined,
  o: { token?: string | null; headers?: Record<string, string> } = {},
) {
  const headers: Record<string, string> = { ...o.headers };
  if (o.token !== null) headers["Authorization"] = `Bearer ${o.token ?? sc.token}`;
  const res = await app.request("/v1/documents", {
    method: "POST",
    headers,
    ...(form ? { body: form } : {}),
  });
  const t = await res.text();
  return { status: res.status, body: t ? JSON.parse(t) : null };
}

function form(files: Array<[Blob, string]>, extra: Record<string, string> = {}): FormData {
  const f = new FormData();
  for (const [b, n] of files) f.append("file", b, n);
  for (const [k, v] of Object.entries(extra)) f.append(k, v);
  return f;
}

describe("POST /v1/documents", () => {
  it("401 sem token", async () => {
    const r = await enviar(form([[jpeg(), "a.jpg"]]), { token: null });
    expect(r.status).toBe(401);
    expect(r.body.error.code).toBe("unauthorized");
  });

  it("a chave do MCP não vale", async () => {
    const r = await enviar(form([[jpeg(), "a.jpg"]]), { token: mcp.key });
    expect(r.status).toBe(401);
  });

  it("guarda um ficheiro: responde já com id, estado e mensagem", async () => {
    onDocumentStored.mockClear();
    const r = await enviar(form([[pdf(), "analises.pdf"]]));
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({
      ok: true,
      status: "unread",
      duplicate: false,
      message: "Guardado. Vou ler e aviso no Claude.",
    });
    expect(r.body.document_id).toMatch(/^[0-9a-f-]{36}$/);
    const d = (
      await h.db.query<any>(
        "select origin, filename, mime_type from arquivo.document where id=$1",
        [r.body.document_id],
      )
    ).rows[0];
    expect(d).toEqual({ origin: "atalho", filename: "analises.pdf", mime_type: "application/pdf" });
    expect(onDocumentStored).toHaveBeenCalledWith(r.body.document_id);
  });

  it("o mesmo ficheiro outra vez: duplicate true e 'Já existia.'", async () => {
    const blob = jpeg();
    const a = await enviar(form([[blob, "a.jpg"]]));
    const n = await contar(h.db, "arquivo.document");
    const b = await enviar(form([[blob, "outro-nome.jpg"]]));
    expect(b.status).toBe(200);
    expect(b.body).toMatchObject({
      document_id: a.body.document_id,
      duplicate: true,
      message: "Já existia.",
    });
    expect(await contar(h.db, "arquivo.document")).toBe(n);
  });

  it("vários ficheiros no mesmo pedido formam um só documento lógico", async () => {
    const r = await enviar(
      form([
        [jpeg(), "1.jpg"],
        [jpeg(), "2.jpg"],
        [jpeg(), "3.jpg"],
      ]),
    );
    expect(r.status).toBe(200);
    expect(r.body.pages).toBe(3);
    const n = await h.db.query<any>(
      `select count(*)::int total, (count(*) filter (where batch_primary_id is null))::int principais
         from arquivo.document where batch_id = (select batch_id from arquivo.document where id=$1)`,
      [r.body.document_id],
    );
    expect(n.rows[0]).toEqual({ total: 3, principais: 1 });
  });

  it("batch_id em pedidos separados junta as páginas", async () => {
    const batch_id = randomUUID();
    const a = await enviar(form([[jpeg(), "1.jpg"]], { batch_id }));
    const b = await enviar(form([[jpeg(), "2.jpg"]], { batch_id }));
    expect(b.body.document_id).toBe(a.body.document_id);
    expect(b.body.duplicate).toBe(false);
  });

  it("batch_id inválido: 400", async () => {
    const r = await enviar(form([[jpeg(), "1.jpg"]], { batch_id: "nao-e-uuid" }));
    expect(r.status).toBe(400);
    expect(r.body.error.code).toBe("invalid_request");
  });

  it("tipo não suportado: 415 no formato de erro", async () => {
    const r = await enviar(form([[new Blob(["texto simples"]), "a.txt"]]));
    expect(r.status).toBe(415);
    expect(r.body).toMatchObject({ ok: false, error: { code: "unsupported_media_type" } });
  });

  it("pedido que não é multipart: 415", async () => {
    const res = await app.request("/v1/documents", {
      method: "POST",
      headers: { Authorization: `Bearer ${sc.token}`, "Content-Type": "application/json" },
      body: "{}",
    });
    expect(res.status).toBe(415);
  });

  it("sem ficheiro: 400", async () => {
    const r = await enviar(form([], { batch_id: randomUUID() }));
    expect(r.status).toBe(400);
    expect(r.body.error.code).toBe("invalid_request");
  });

  it("ficheiro de mais de 25 MB: 413", async () => {
    const grande = new Uint8Array(MAX_ORIGINAL_BYTES + 1);
    grande.set([0xff, 0xd8, 0xff]);
    const n = await contar(h.db, "arquivo.document");
    const r = await enviar(form([[new Blob([grande]), "grande.jpg"]]));
    expect(r.status).toBe(413);
    expect(r.body.error.code).toBe("payload_too_large");
    expect(await contar(h.db, "arquivo.document")).toBe(n);
  });

  it("Content-Length enorme: 413 antes de ler o corpo", async () => {
    const res = await app.request("/v1/documents", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${sc.token}`,
        "Content-Type": "multipart/form-data; boundary=x",
        "Content-Length": String(500 * 1024 * 1024),
      },
      body: "--x--",
    });
    expect(res.status).toBe(413);
    expect(((await res.json()) as any).error.code).toBe("payload_too_large");
  });

  it("PDF com palavra-passe: guarda e devolve read_error", async () => {
    const r = await enviar(form([[new Blob([await pdfComPalavraPasse()]), "protegido.pdf"]]));
    expect(r.status).toBe(200);
    expect(r.body.status).toBe("read_error");
  });

  it("sem armazenamento configurado: 500 sem detalhes", async () => {
    const saida: string[] = [];
    const erro = vi
      .spyOn(process.stderr, "write")
      .mockImplementation((c) => (saida.push(String(c)), true));
    const sem = createApp({
      config: loadConfig({
        NODE_ENV: "test",
        MCP_API_KEY_SHA256: mcp.sha256,
        SHORTCUTS_TOKEN_SHA256: sc.sha256,
      }),
      db: h.db,
    });
    const res = await sem.request("/v1/documents", {
      method: "POST",
      headers: { Authorization: `Bearer ${sc.token}` },
      body: form([[jpeg(), "a.jpg"]]),
    });
    erro.mockRestore();
    expect(saida.join("")).not.toContain("a.jpg");
    expect(res.status).toBe(500);
  });

  it("falha do armazenamento: 503 com Retry-After e mensagem em português", async () => {
    const saida: string[] = [];
    const erro = vi
      .spyOn(process.stderr, "write")
      .mockImplementation((c) => (saida.push(String(c)), true));
    const put = vi.spyOn(store, "put").mockRejectedValueOnce(new StoreError("store_timeout", "x"));
    const res = await app.request("/v1/documents", {
      method: "POST",
      headers: { Authorization: `Bearer ${sc.token}` },
      body: form([[jpeg(), "segredo.jpg"]]),
    });
    put.mockRestore();
    erro.mockRestore();
    expect(res.status).toBe(503);
    expect(res.headers.get("Retry-After")).toBe("30");
    const b = (await res.json()) as any;
    expect(b.error.message).toBe("Não consegui guardar agora. Tenta outra vez daqui a pouco.");
    expect(saida.join("")).toContain("store_timeout");
    expect(saida.join("")).not.toContain("segredo");
  });

  it("vários ficheiros: um inválido recusa o pedido todo sem gravar nenhum", async () => {
    const n = await contar(h.db, "arquivo.document");
    const r = await enviar(
      form([
        [jpeg(), "1.jpg"],
        [new Blob(["texto"]), "2.txt"],
      ]),
    );
    expect(r.status).toBe(415);
    expect(await contar(h.db, "arquivo.document")).toBe(n);
  });

  it("nome só com espaços é guardado como null", async () => {
    const r = await enviar(form([[jpeg(), "   "]]));
    expect(r.status).toBe(200);
    const d = (
      await h.db.query<any>("select filename from arquivo.document where id=$1", [
        r.body.document_id,
      ])
    ).rows[0];
    expect(d.filename).toBeNull();
  });

  it("/mcp: Content-Length acima de 24 MiB dá 413 antes de ler o corpo", async () => {
    const res = await app.request("/mcp", {
      method: "POST",
      headers: {
        Host: "localhost",
        Authorization: `Bearer ${mcp.key}`,
        "Content-Type": "application/json",
        "Content-Length": String(30 * 1024 * 1024),
      },
      body: "{}",
    });
    expect(res.status).toBe(413);
  });
});
