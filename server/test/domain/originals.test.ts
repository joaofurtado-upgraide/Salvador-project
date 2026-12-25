/* eslint-disable @typescript-eslint/no-explicit-any */
import { pdfComPalavraPasse } from "../helpers/pdf-files.js";
import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { DomainError } from "../../src/domain/errors.js";
import {
  ingestOriginal,
  PayloadTooLargeError,
  UnsupportedMediaError,
} from "../../src/domain/originals.js";
import { MemoryOriginalStore } from "../../src/store/memory.js";
import { MAX_ORIGINAL_BYTES, StoreError } from "../../src/store/original-store.js";
import { createMigratedDatabase, type TestDatabase } from "../helpers/db.js";
import { contar, ctx, openAppDb } from "../helpers/domain.js";

let tdb: TestDatabase;
let h: ReturnType<typeof openAppDb>;
beforeAll(async () => {
  tdb = await createMigratedDatabase();
  h = openAppDb(tdb.appUrl);
});
afterAll(async () => {
  await h.pool.end();
  await tdb.drop();
});

const jpeg = (n = 64) => Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, ...randomBytes(n)]);
const pdf = (extra = "") =>
  new TextEncoder().encode(`%PDF-1.7\n${randomUUID()}\ntrailer\n<< /Size 2 ${extra}>>\n%%EOF`);

const base = { filename: "analises-ficticias.pdf", origin: "atalho" as const };

describe("ingestOriginal", () => {
  it("grava no store, em arquivo.document e em document_status (unread)", async () => {
    const store = new MemoryOriginalStore();
    const put = vi.spyOn(store, "put");
    const bytes = pdf();
    const r = await ingestOriginal(h.db, store, ctx, {
      ...base,
      bytes,
      mimeType: "application/pdf",
    });
    expect(r).toMatchObject({ duplicate: false, status: "unread" });
    expect(r.document_id).toBe(r.page_id);
    expect(put).toHaveBeenCalledTimes(1);
    expect(put.mock.calls[0]?.[0].appProperties?.["hh_document_id"]).toBe(r.document_id);
    const d = (
      await h.db.query<any>("select * from arquivo.document where id = $1", [r.document_id])
    ).rows[0];
    expect(d).toMatchObject({
      storage_driver: "memory",
      filename: "analises-ficticias.pdf",
      mime_type: "application/pdf",
      origin: "atalho",
      batch_id: null,
      batch_primary_id: null,
    });
    expect(Number(d.size_bytes)).toBe(bytes.byteLength);
    expect(d.storage_key).toMatch(/^originais\/2026\//);
    expect(await store.get(d.storage_key)).toEqual(bytes);
    const s = (
      await h.db.query<any>("select * from factos.document_status where document_id = $1", [
        r.document_id,
      ])
    ).rows[0];
    expect(s).toMatchObject({ status: "unread", read_error_code: null });
  });

  it("auditoria só com nomes de campos, nunca o nome do ficheiro", async () => {
    const r = await ingestOriginal(h.db, new MemoryOriginalStore(), ctx, {
      ...base,
      filename: "segredo-do-ficheiro.pdf",
      bytes: pdf(),
      mimeType: "application/pdf",
    });
    const a = (
      await h.db.query<any>(
        "select * from sistema.audit_log where entity_id = $1 and action = 'ingest_original'",
        [r.document_id],
      )
    ).rows;
    expect(a).toHaveLength(1);
    expect(JSON.stringify(a)).not.toContain("segredo-do-ficheiro");
    expect(a[0].fields).toContain("sha256");
  });

  it("duplicado: devolve o mesmo id, sem gravar nada nem chamar o store", async () => {
    const store = new MemoryOriginalStore();
    const bytes = jpeg();
    const a = await ingestOriginal(h.db, store, ctx, { ...base, bytes, mimeType: "image/jpeg" });
    const put = vi.spyOn(store, "put");
    const docs = await contar(h.db, "arquivo.document");
    const audit = await contar(h.db, "sistema.audit_log");
    const b = await ingestOriginal(h.db, store, ctx, { ...base, bytes, mimeType: "image/jpeg" });
    expect(b).toMatchObject({ document_id: a.document_id, duplicate: true, status: "unread" });
    expect(put).not.toHaveBeenCalled();
    expect(await contar(h.db, "arquivo.document")).toBe(docs);
    expect(await contar(h.db, "sistema.audit_log")).toBe(audit);
  });

  it("pedidos concorrentes com os mesmos bytes: um só documento", async () => {
    const store = new MemoryOriginalStore();
    const bytes = jpeg();
    const rs = await Promise.all(
      [1, 2, 3].map(() =>
        ingestOriginal(h.db, store, ctx, { ...base, bytes, mimeType: "image/jpeg" }),
      ),
    );
    expect(new Set(rs.map((r) => r.document_id)).size).toBe(1);
    expect(rs.filter((r) => !r.duplicate)).toHaveLength(1);
  });

  it("o tipo vem dos bytes: o cabeçalho enganador não conta", async () => {
    const r = await ingestOriginal(h.db, new MemoryOriginalStore(), ctx, {
      ...base,
      filename: "foto.heic",
      bytes: jpeg(),
      mimeType: "application/octet-stream",
    });
    const d = (
      await h.db.query<any>("select mime_type from arquivo.document where id=$1", [r.document_id])
    ).rows[0];
    expect(d.mime_type).toBe("image/jpeg");
  });

  it("tipo não suportado: UnsupportedMediaError (VALIDATION) sem gravar", async () => {
    const store = new MemoryOriginalStore();
    const put = vi.spyOn(store, "put");
    const docs = await contar(h.db, "arquivo.document");
    const err = await ingestOriginal(h.db, store, ctx, {
      ...base,
      bytes: new TextEncoder().encode("isto é texto"),
      mimeType: "application/pdf",
    }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(UnsupportedMediaError);
    expect((err as DomainError).code).toBe("VALIDATION");
    expect(put).not.toHaveBeenCalled();
    expect(await contar(h.db, "arquivo.document")).toBe(docs);
  });

  it("ficheiro vazio e demasiado grande são recusados", async () => {
    const store = new MemoryOriginalStore();
    await expect(
      ingestOriginal(h.db, store, ctx, {
        ...base,
        bytes: new Uint8Array(0),
        mimeType: "application/pdf",
      }),
    ).rejects.toBeInstanceOf(DomainError);
    const grande = new Uint8Array(MAX_ORIGINAL_BYTES + 1);
    grande.set([0xff, 0xd8, 0xff]);
    await expect(
      ingestOriginal(h.db, store, ctx, { ...base, bytes: grande, mimeType: "image/jpeg" }),
    ).rejects.toBeInstanceOf(PayloadTooLargeError);
    await expect(
      ingestOriginal(h.db, store, ctx, {
        ...base,
        bytes: jpeg(1000),
        mimeType: "image/jpeg",
        maxBytes: 500,
      }),
    ).rejects.toBeInstanceOf(PayloadTooLargeError);
  });

  it("origem inválida: VALIDATION", async () => {
    await expect(
      ingestOriginal(h.db, new MemoryOriginalStore(), ctx, {
        ...base,
        origin: "outra" as never,
        bytes: jpeg(),
        mimeType: "image/jpeg",
      }),
    ).rejects.toMatchObject({ code: "VALIDATION" });
  });

  it("PDF com palavra-passe: guardado tal como chegou, read_error / pdf_password", async () => {
    const store = new MemoryOriginalStore();
    const bytes = await pdfComPalavraPasse();
    const r = await ingestOriginal(h.db, store, ctx, {
      ...base,
      bytes,
      mimeType: "application/pdf",
    });
    expect(r.status).toBe("read_error");
    const s = (
      await h.db.query<any>(
        "select status, read_error_code from factos.document_status where document_id=$1",
        [r.document_id],
      )
    ).rows[0];
    expect(s).toEqual({ status: "read_error", read_error_code: "pdf_password" });
    const d = (
      await h.db.query<any>("select storage_key from arquivo.document where id=$1", [r.document_id])
    ).rows[0];
    expect(await store.get(d.storage_key)).toEqual(bytes);
  });

  it("lote: o primeiro é o principal; os outros ligam-se a ele e não têm estado", async () => {
    const store = new MemoryOriginalStore();
    const batchId = randomUUID();
    const rs = [];
    for (let i = 0; i < 3; i++) {
      rs.push(
        await ingestOriginal(
          h.db,
          store,
          { ...ctx, now: new Date(ctx.now!.getTime() + i * 1000) },
          {
            ...base,
            filename: `pagina-${i}.jpg`,
            bytes: jpeg(),
            mimeType: "image/jpeg",
            batchId,
          },
        ),
      );
    }
    const [p1, p2, p3] = rs as [(typeof rs)[0], (typeof rs)[0], (typeof rs)[0]];
    expect(p1.document_id).toBe(p1.page_id);
    expect(p2.document_id).toBe(p1.page_id);
    expect(p3.document_id).toBe(p1.page_id);
    expect(p2.page_id).not.toBe(p1.page_id);
    expect(p2.status).toBe("unread");
    const docs = (
      await h.db.query<any>(
        "select id, batch_id, batch_primary_id, received_at from arquivo.document where batch_id=$1 order by received_at",
        [batchId],
      )
    ).rows;
    expect(docs.map((d: any) => d.id)).toEqual([p1.page_id, p2.page_id, p3.page_id]);
    expect(docs.map((d: any) => d.batch_primary_id)).toEqual([null, p1.page_id, p1.page_id]);
    const st = await h.db.query<any>(
      "select document_id from factos.document_status where document_id = any($1)",
      [docs.map((d: any) => d.id)],
    );
    expect(st.rows.map((r: any) => r.document_id)).toEqual([p1.page_id]);
  });

  it("página que chega depois de o principal ser lido: pendente volta a unread; confirmado fica", async () => {
    const store = new MemoryOriginalStore();
    const pagina = (batchId: string, i: number) =>
      ingestOriginal(
        h.db,
        store,
        { ...ctx, now: new Date(ctx.now!.getTime() + i * 1000) },
        { ...base, filename: `p-${i}.jpg`, bytes: jpeg(), mimeType: "image/jpeg", batchId },
      );
    const estado = async (id: string) =>
      (
        await h.db.query<any>("select status from factos.document_status where document_id=$1", [
          id,
        ])
      ).rows[0].status;
    // pendente: relê-se com todas as páginas
    const b1 = randomUUID();
    const a = await pagina(b1, 0);
    await h.db.query("update factos.document_status set status='pending' where document_id=$1", [
      a.document_id,
    ]);
    await h.db.query(
      "insert into sistema.document_read (document_id, started_at, attempts, finished_at) values ($1, now(), 2, now())",
      [a.document_id],
    );
    const b = await pagina(b1, 1);
    expect(b.status).toBe("unread");
    expect(await estado(a.document_id)).toBe("unread");
    const lease = await h.db.query<any>(
      "select attempts from sistema.document_read where document_id=$1",
      [a.document_id],
    );
    expect(lease.rows[0].attempts).toBe(1);
    // confirmado: nada muda
    const b2 = randomUUID();
    const c = await pagina(b2, 0);
    await h.db.query("update factos.document_status set status='confirmed' where document_id=$1", [
      c.document_id,
    ]);
    const d = await pagina(b2, 1);
    expect(d.status).toBe("confirmed");
    expect(await estado(c.document_id)).toBe("confirmed");
  });

  it("lote em paralelo: um único principal", async () => {
    const store = new MemoryOriginalStore();
    const batchId = randomUUID();
    const rs = await Promise.all(
      [1, 2, 3, 4].map(() =>
        ingestOriginal(h.db, store, ctx, {
          ...base,
          bytes: jpeg(),
          mimeType: "image/jpeg",
          batchId,
        }),
      ),
    );
    expect(new Set(rs.map((r) => r.document_id)).size).toBe(1);
    const n = await h.db.query<any>(
      "select count(*)::int n from arquivo.document where batch_id=$1 and batch_primary_id is null",
      [batchId],
    );
    expect(n.rows[0].n).toBe(1);
  });

  it("duplicado numa página de lote devolve o documento lógico", async () => {
    const store = new MemoryOriginalStore();
    const batchId = randomUUID();
    await ingestOriginal(h.db, store, ctx, {
      ...base,
      bytes: jpeg(),
      mimeType: "image/jpeg",
      batchId,
    });
    const bytes = jpeg();
    const p2 = await ingestOriginal(h.db, store, ctx, {
      ...base,
      bytes,
      mimeType: "image/jpeg",
      batchId,
    });
    const again = await ingestOriginal(h.db, store, ctx, {
      ...base,
      bytes,
      mimeType: "image/jpeg",
      batchId,
    });
    expect(again).toMatchObject({
      duplicate: true,
      document_id: p2.document_id,
      page_id: p2.page_id,
    });
  });

  it("chama o gancho onDocumentStored só para originais novos, com o id lógico", async () => {
    const store = new MemoryOriginalStore();
    const hook = vi.fn();
    const bytes = jpeg();
    const a = await ingestOriginal(
      h.db,
      store,
      ctx,
      { ...base, bytes, mimeType: "image/jpeg" },
      { onDocumentStored: hook },
    );
    await ingestOriginal(
      h.db,
      store,
      ctx,
      { ...base, bytes, mimeType: "image/jpeg" },
      { onDocumentStored: hook },
    );
    expect(hook).toHaveBeenCalledTimes(1);
    expect(hook).toHaveBeenCalledWith(a.document_id);
  });

  it("um gancho que falha não estraga o upload", async () => {
    const r = await ingestOriginal(
      h.db,
      new MemoryOriginalStore(),
      ctx,
      { ...base, bytes: jpeg(), mimeType: "image/jpeg" },
      {
        onDocumentStored: () => {
          throw new Error("falhou");
        },
      },
    );
    expect(r.duplicate).toBe(false);
  });

  it("put ok, insert falha, nova tentativa funciona (o blob órfão é reutilizado)", async () => {
    const store = new MemoryOriginalStore();
    const bytes = jpeg();
    const partido = {
      ...h.db,
      transaction: vi.fn().mockRejectedValueOnce(new Error("boom")),
    } as unknown as typeof h.db;
    await expect(
      ingestOriginal(partido, store, ctx, { ...base, bytes, mimeType: "image/jpeg" }),
    ).rejects.toThrow("boom");
    const sha = (await import("../../src/store/original-store.js")).sha256Hex(bytes);
    expect(await store.findBySha256(sha)).not.toBeNull();
    expect(
      (await h.db.query("select 1 from arquivo.document where sha256=$1", [sha])).rowCount,
    ).toBe(0);
    const r = await ingestOriginal(h.db, store, ctx, { ...base, bytes, mimeType: "image/jpeg" });
    expect(r.duplicate).toBe(false);
  });

  it("a transação não fica aberta durante o put", async () => {
    const store = new MemoryOriginalStore();
    const tx = vi.spyOn(h.db, "transaction");
    const put = vi.spyOn(store, "put").mockImplementation(async (i) => {
      expect(tx).not.toHaveBeenCalled();
      return { key: `originais/2026/${i.sha256}` };
    });
    await ingestOriginal(h.db, store, ctx, { ...base, bytes: jpeg(), mimeType: "image/jpeg" });
    expect(put).toHaveBeenCalledTimes(1);
    tx.mockRestore();
  });

  it("nome só com espaços fica null; o driver vem do store", async () => {
    const r = await ingestOriginal(h.db, new MemoryOriginalStore(), ctx, {
      ...base,
      filename: "   ",
      bytes: jpeg(),
      mimeType: "image/jpeg",
    });
    const d = (
      await h.db.query<any>("select filename, storage_driver from arquivo.document where id=$1", [
        r.page_id,
      ])
    ).rows[0];
    expect(d).toEqual({ filename: null, storage_driver: "memory" });
  });

  it("falha do store (StoreError) propaga sem gravar nada", async () => {
    const store = new MemoryOriginalStore();
    vi.spyOn(store, "put").mockRejectedValue(new StoreError("store_timeout", "x"));
    const n = await contar(h.db, "arquivo.document");
    await expect(
      ingestOriginal(h.db, store, ctx, { ...base, bytes: jpeg(), mimeType: "image/jpeg" }),
    ).rejects.toBeInstanceOf(StoreError);
    expect(await contar(h.db, "arquivo.document")).toBe(n);
  });
});
