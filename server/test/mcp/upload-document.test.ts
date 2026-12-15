/* eslint-disable @typescript-eslint/no-explicit-any */
import { randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { MemoryOriginalStore } from "../../src/store/memory.js";
import { StoreError } from "../../src/store/original-store.js";
import { createMigratedDatabase, type TestDatabase } from "../helpers/db.js";
import { contar, openAppDb } from "../helpers/domain.js";
import { criarCliente, type Cliente } from "../helpers/read-tools.js";

let tdb: TestDatabase;
let h: ReturnType<typeof openAppDb>;
let cliente: Cliente;
let semStore: Cliente;
const store = new MemoryOriginalStore();
const onDocumentStored = vi.fn();
beforeAll(async () => {
  tdb = await createMigratedDatabase();
  h = openAppDb(tdb.appUrl);
  cliente = criarCliente(h.db, undefined, { store, onDocumentStored });
  semStore = criarCliente(h.db);
});
afterAll(async () => {
  await h.pool.end();
  await tdb.drop();
});

const jpeg = (n = 64) => Buffer.from([0xff, 0xd8, 0xff, 0xe0, ...randomBytes(n)]);

describe("upload_document", () => {
  it("guarda o ficheiro (base64) com origem artefacto", async () => {
    onDocumentStored.mockClear();
    const bytes = jpeg();
    const r = await cliente.chamar("upload_document", {
      filename: "foto.jpg",
      mime_type: "image/jpeg",
      content_base64: bytes.toString("base64"),
    });
    expect(r.body.result.isError).toBeFalsy();
    const s = r.body.result.structuredContent;
    expect(s).toMatchObject({ status: "unread", duplicate: false });
    expect(s.confirmation_pt).toMatch(/guardado/i);
    const d = (
      await h.db.query<any>(
        "select origin, filename, size_bytes from arquivo.document where id=$1",
        [s.document_id],
      )
    ).rows[0];
    expect(d).toMatchObject({ origin: "artefacto", filename: "foto.jpg" });
    expect(Number(d.size_bytes)).toBe(bytes.length);
    expect(onDocumentStored).toHaveBeenCalledWith(s.document_id);
  });

  it("duplicado: duplicate true, nada novo", async () => {
    const content_base64 = jpeg().toString("base64");
    const a = await cliente.chamar("upload_document", {
      filename: "a.jpg",
      mime_type: "image/jpeg",
      content_base64,
    });
    const n = await contar(h.db, "arquivo.document");
    const b = await cliente.chamar("upload_document", {
      filename: "b.jpg",
      mime_type: "image/jpeg",
      content_base64,
    });
    expect(b.body.result.structuredContent).toMatchObject({
      document_id: a.body.result.structuredContent.document_id,
      duplicate: true,
    });
    expect(b.body.result.structuredContent.confirmation_pt).toMatch(/já existia/i);
    expect(await contar(h.db, "arquivo.document")).toBe(n);
  });

  it("base64 inválido: erro em português", async () => {
    for (const lixo of ["isto não é base64!", "abc", "YQ=a", "YQ==YQ=="]) {
      const r = await cliente.chamar("upload_document", {
        filename: "a.jpg",
        mime_type: "image/jpeg",
        content_base64: lixo,
      });
      expect(r.body.result.isError, lixo).toBe(true);
      expect(r.body.result.content[0].text).toMatch(/base64|inválid/i);
    }
  });

  it("tipo não suportado: erro em português", async () => {
    const r = await cliente.chamar("upload_document", {
      filename: "a.txt",
      mime_type: "text/plain",
      content_base64: Buffer.from("olá").toString("base64"),
    });
    expect(r.body.result.isError).toBe(true);
    expect(r.body.result.content[0].text).toMatch(/tipo|suportad/i);
  });

  it("mais de 16 MiB: erro", async () => {
    const grande = Buffer.alloc(16 * 1024 * 1024 + 1);
    grande.set([0xff, 0xd8, 0xff]);
    const r = await cliente.chamar("upload_document", {
      filename: "g.jpg",
      mime_type: "image/jpeg",
      content_base64: grande.toString("base64"),
    });
    expect(r.body.result.isError).toBe(true);
    expect(r.body.result.content[0].text).toMatch(/16/);
  });

  it("campos em falta: erro de validação", async () => {
    const r = await cliente.chamar("upload_document", { filename: "a.jpg" });
    expect(r.body.result.isError).toBe(true);
  });

  it("sem armazenamento configurado: erro interno sem detalhes", async () => {
    const saida: string[] = [];
    const erro = vi
      .spyOn(process.stderr, "write")
      .mockImplementation((c) => (saida.push(String(c)), true));
    const r = await semStore.chamar("upload_document", {
      filename: "a.jpg",
      mime_type: "image/jpeg",
      content_base64: jpeg().toString("base64"),
    });
    erro.mockRestore();
    expect(r.body.result.isError).toBe(true);
    expect(r.body.result.content[0].text).toMatch(/erro interno/i);
    expect(saida.join("")).not.toContain("a.jpg");
  });

  it("falha do armazenamento: isError com mensagem em português e código estável no log", async () => {
    const saida: string[] = [];
    const erro = vi
      .spyOn(process.stderr, "write")
      .mockImplementation((c) => (saida.push(String(c)), true));
    const put = vi
      .spyOn(store, "put")
      .mockRejectedValueOnce(new StoreError("store_auth_failed", "x"));
    const r = await cliente.chamar("upload_document", {
      filename: "segredo.jpg",
      mime_type: "image/jpeg",
      content_base64: jpeg().toString("base64"),
    });
    put.mockRestore();
    erro.mockRestore();
    expect(r.body.result.isError).toBe(true);
    expect(r.body.result.content[0].text).toBe(
      "Não consegui guardar agora. Tenta outra vez daqui a pouco.",
    );
    expect(saida.join("")).toContain("store_auth_failed");
    expect(saida.join("")).not.toContain("segredo");
  });
});
