import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  MAX_INBOX_ATTEMPTS,
  MAX_RESTORE_ATTEMPTS,
  MAX_RESTORES_PER_RUN,
  runDriveInbox,
} from "../../src/domain/drive-inbox.js";
import { DriveOriginalStore, type DriveStoreOptions } from "../../src/store/drive.js";
import { getStatus } from "../../src/domain/status.js";
import { DriveInbox } from "../../src/store/drive-inbox.js";
import { StoreError } from "../../src/store/original-store.js";
import { connectWithRetry, createMigratedDatabase, type TestDatabase } from "../helpers/db.js";
import { contar, ctx, openAppDb } from "../helpers/domain.js";
import {
  FAKE_DRIVE_ID,
  FAKE_TOKEN,
  startFakeDrive,
  type FakeDrive,
} from "../helpers/fake-drive.js";

let tdb: TestDatabase;
let h: ReturnType<typeof openAppDb>;
let fake: FakeDrive;
beforeAll(async () => {
  tdb = await createMigratedDatabase();
  h = openAppDb(tdb.appUrl);
  fake = await startFakeDrive();
});
afterAll(async () => {
  await fake.close();
  await h.pool.end();
  await tdb.drop();
});

const options = (): DriveStoreOptions => ({
  sharedDriveId: FAKE_DRIVE_ID,
  getAccessToken: () => Promise.resolve(FAKE_TOKEN),
  apiBase: `${fake.url}/drive/v3`,
  uploadBase: `${fake.url}/upload/drive/v3`,
});
const pdf = () => Buffer.from(`%PDF-1.7\n${randomUUID()}\ntrailer\n<< /Size 2 >>\n%%EOF`);
const jpeg = () => Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), randomBytes(64)]);

function deps(extra: { shouldStop?: () => boolean } = {}) {
  return {
    db: h.db,
    inbox: new DriveInbox(options()),
    store: new DriveOriginalStore(options()),
    ctx,
    ...extra,
  };
}
async function limparEstado(): Promise<void> {
  const c = await connectWithRetry(tdb.ownerUrl);
  try {
    await c.query("delete from sistema.drive_inbox_file");
    await c.query("delete from sistema.drive_inbox_state");
  } finally {
    await c.end();
  }
}
const entrada = () => fake.folderId("Entrada")!;
const naEntrada = () =>
  [...fake.files.values()].filter((f) => f.parents.includes(entrada()) && !f.trashed);

beforeEach(async () => {
  // Estado limpo: a fila e o token (o Drive falso e a base partilham-se entre os testes do ficheiro).
  await limparEstado();
  fake.violations.length = 0;
  fake.expireTokens = false;
  fake.expireStatus = 404;
  fake.patchStatus = null;
});
afterEach(() => {
  expect(fake.violations).toEqual([]);
});

async function documentos(): Promise<number> {
  return contar(h.db, "arquivo.document");
}
async function auditoria(action: string) {
  const r = await h.db.query<{ entity_id: string | null; fields: string[]; result: string }>(
    "select entity_id, fields, result from sistema.audit_log where action = $1 order by id",
    [action],
  );
  return r.rows;
}

describe("runDriveInbox", () => {
  it("cria a pasta Entrada se não existir e sem token lista a pasta e ingere os ficheiros", async () => {
    const d = deps();
    const primeira = await runDriveInbox(d); // cria a pasta e o token
    expect(primeira).toMatchObject({ status: "done", restarted: true, ingested: 0 });
    expect(fake.folderId("Entrada")).toBeDefined();
    const antes = await documentos();

    // Um ficheiro já lá estava quando não havia token (histórico do setup).
    await limparEstado();
    const bytes = pdf();
    const id = fake.addFile({ name: "historico-ficticio.pdf", parents: [entrada()], bytes });
    const r = await runDriveInbox(d);
    expect(r).toMatchObject({ ingested: 1, duplicates: 0, failed: 0, restarted: true });
    expect(await documentos()).toBe(antes + 1);
    // Gravado no sítio definitivo e fora da Entrada.
    const doc = (
      await h.db.query<{
        storage_driver: string;
        origin: string;
        filename: string;
        drive_file_id: string;
      }>(
        "select storage_driver, origin, filename, drive_file_id from arquivo.document order by received_at desc limit 1",
      )
    ).rows[0]!;
    expect(doc).toMatchObject({
      storage_driver: "drive",
      origin: "drive",
      filename: "historico-ficticio.pdf",
    });
    const guardado = fake.files.get(doc.drive_file_id)!;
    expect(guardado.parents[0]).not.toBe(entrada());
    expect(guardado.bytes.equals(bytes)).toBe(true);
    expect(guardado.appProperties["hh_sha256"]).toHaveLength(64);
    expect(fake.files.get(id)!.trashed).toBe(true);
    expect(naEntrada()).toHaveLength(0);
    expect((await auditoria("drive_inbox_ingested")).at(-1)).toMatchObject({ result: "ok" });
  });

  it("lê o changes.list a partir do token guardado: ficheiros novos entram, os antigos não se repetem", async () => {
    const d = deps();
    await runDriveInbox(d);
    const token = (
      await h.db.query<{ page_token: string }>("select page_token from sistema.drive_inbox_state")
    ).rows[0]!.page_token;
    const a = fake.addFile({ name: "a.pdf", parents: [entrada()], bytes: pdf() });
    const b = fake.addFile({
      name: "b.jpg",
      parents: [entrada()],
      bytes: jpeg(),
      mimeType: "image/jpeg",
    });
    const antes = await documentos();
    const r = await runDriveInbox(d);
    expect(r).toMatchObject({ ingested: 2, restarted: false });
    expect(await documentos()).toBe(antes + 2);
    expect(fake.files.get(a)!.trashed).toBe(true);
    expect(fake.files.get(b)!.trashed).toBe(true);
    const novo = (
      await h.db.query<{ page_token: string }>("select page_token from sistema.drive_inbox_state")
    ).rows[0]!.page_token;
    expect(Number(novo)).toBeGreaterThan(Number(token));
    // Nada novo (só os eventos das nossas próprias escritas): não faz nada.
    const vazia = await runDriveInbox(d);
    expect(vazia).toMatchObject({ ingested: 0, duplicates: 0, failed: 0, restored: 0, pending: 0 });
  });

  it("ficheiros fora da Entrada e pastas dentro dela não são ingeridos", async () => {
    const d = deps();
    await runDriveInbox(d);
    const antes = await documentos();
    fake.addFile({ name: "noutro-sitio.pdf", parents: [FAKE_DRIVE_ID], bytes: pdf() });
    fake.addFile({
      name: "subpasta",
      parents: [entrada()],
      bytes: Buffer.alloc(0),
      mimeType: "application/vnd.google-apps.folder",
    });
    const r = await runDriveInbox(d);
    expect(r).toMatchObject({ ingested: 0, failed: 0, pending: 0 });
    expect(await documentos()).toBe(antes);
  });

  it("duplicado (mesmo SHA-256): sai da Entrada sem criar outro documento e fica registado", async () => {
    const d = deps();
    await runDriveInbox(d);
    const bytes = pdf();
    fake.addFile({ name: "original.pdf", parents: [entrada()], bytes });
    await runDriveInbox(d);
    const antes = await documentos();
    const uploads = fake.uploads.length;
    const copia = fake.addFile({ name: "copia.pdf", parents: [entrada()], bytes });
    const r = await runDriveInbox(d);
    expect(r).toMatchObject({ ingested: 0, duplicates: 1, failed: 0 });
    expect(await documentos()).toBe(antes);
    expect(fake.uploads.length).toBe(uploads); // nada novo gravado em Originais
    expect(fake.files.get(copia)!.trashed).toBe(true);
    const reg = await auditoria("drive_inbox_duplicate");
    expect(reg).toHaveLength(1);
    expect(reg[0]!.entity_id).toBeTruthy();
    const f = await h.db.query<{ state: string }>(
      "select state from sistema.drive_inbox_file where drive_file_id = $1",
      [copia],
    );
    expect(f.rows[0]!.state).toBe("duplicate");
  });

  it("duplicado: não descarrega o ficheiro (o checksum do Drive chega)", async () => {
    const d = deps();
    await runDriveInbox(d);
    const bytes = pdf();
    fake.addFile({ name: "x.pdf", parents: [entrada()], bytes });
    await runDriveInbox(d);
    const copia = fake.addFile({ name: "y.pdf", parents: [entrada()], bytes });
    const download = vi.spyOn(d.inbox, "download");
    const r = await runDriveInbox(d);
    expect(r.duplicates).toBe(1);
    expect(download).not.toHaveBeenCalled();
    expect(fake.files.get(copia)!.trashed).toBe(true);
  });

  it("tipo não suportado: fica na Entrada, falha à primeira e não se repete", async () => {
    const d = deps();
    await runDriveInbox(d);
    const id = fake.addFile({
      name: "texto.txt",
      parents: [entrada()],
      bytes: Buffer.from("isto não é um PDF nem uma fotografia"),
      mimeType: "text/plain",
    });
    const r = await runDriveInbox(d);
    expect(r).toMatchObject({ ingested: 0, failed: 1, pending: 0 });
    expect(fake.files.get(id)!.trashed).toBeFalsy();
    const f = (
      await h.db.query<{ attempts: number; error_code: string; state: string }>(
        "select attempts, error_code, state from sistema.drive_inbox_file where drive_file_id = $1",
        [id],
      )
    ).rows[0]!;
    expect(f).toMatchObject({ attempts: MAX_INBOX_ATTEMPTS, state: "pending" });
    expect(f.error_code).toBeTruthy();
    const outra = await runDriveInbox(d);
    expect(outra.failed).toBe(0);
  });

  it("falha transitória: fica na Entrada e é tentada de novo até ao limite de tentativas", async () => {
    const d = deps();
    await runDriveInbox(d);
    const id = fake.addFile({ name: "z.pdf", parents: [entrada()], bytes: pdf() });
    const store = d.store;
    const put = vi
      .spyOn(store, "put")
      .mockRejectedValue(new StoreError("store_request_failed", "x"));
    for (let i = 1; i <= MAX_INBOX_ATTEMPTS; i++) {
      const r = await runDriveInbox(d);
      expect(r.failed).toBe(1);
      expect(fake.files.get(id)!.trashed).toBeFalsy();
    }
    const esgotado = await runDriveInbox(d);
    expect(esgotado).toMatchObject({ failed: 0, pending: 0 });
    expect(put).toHaveBeenCalledTimes(MAX_INBOX_ATTEMPTS);
    put.mockRestore();
    // Um evento sem conteúdo novo (fantasma) não devolve tentativas.
    fake.changeLog.push(id);
    expect(await runDriveInbox(d)).toMatchObject({ failed: 0, pending: 0, ingested: 0 });
    expect(fake.files.get(id)!.trashed).toBeFalsy();
    // Um conteúdo novo (editado) dá-lhe tentativas novas.
    fake.files.get(id)!.bytes = pdf();
    fake.changeLog.push(id);
    const ok = await runDriveInbox(d);
    expect(ok).toMatchObject({ ingested: 1, failed: 0 });
    expect(fake.files.get(id)!.trashed).toBe(true);
  });

  it("ficheiro que desapareceu entretanto fica 'gone', sem erro", async () => {
    const d = deps();
    await runDriveInbox(d);
    const id = fake.addFile({ name: "g.pdf", parents: [entrada()], bytes: pdf() });
    const r = await runDriveInbox({ ...d, shouldStop: () => true });
    expect(r.pending).toBe(1);
    fake.files.delete(id);
    const depois = await runDriveInbox(d);
    expect(depois).toMatchObject({ ingested: 0, failed: 0, pending: 0 });
    const f = await h.db.query<{ state: string }>(
      "select state from sistema.drive_inbox_file where drive_file_id = $1",
      [id],
    );
    expect(f.rows[0]!.state).toBe("gone");
  });

  it("shouldStop deixa os ficheiros por tratar na fila para a janela seguinte", async () => {
    const d = deps();
    await runDriveInbox(d);
    fake.addFile({ name: "1.pdf", parents: [entrada()], bytes: pdf() });
    fake.addFile({ name: "2.pdf", parents: [entrada()], bytes: pdf() });
    const parada = await runDriveInbox({ ...d, shouldStop: () => true });
    expect(parada).toMatchObject({ ingested: 0, pending: 2 });
    const seguinte = await runDriveInbox(d);
    expect(seguinte).toMatchObject({ ingested: 2, pending: 0 });
  });

  it("token caducado: recomeça pela listagem da pasta, sem duplicar", async () => {
    const d = deps();
    await runDriveInbox(d);
    const id = fake.addFile({ name: "t.pdf", parents: [entrada()], bytes: pdf() });
    fake.expireTokens = true;
    const r = await runDriveInbox(d);
    // changes.list dá 404, mas a listagem também usa o token novo: o ficheiro é apanhado na mesma
    expect(r).toMatchObject({ restarted: true, ingested: 1 });
    expect(fake.files.get(id)!.trashed).toBe(true);
    fake.expireTokens = false;
    const seguinte = await runDriveInbox(d);
    expect(seguinte).toMatchObject({ restarted: false, ingested: 0 });
  });

  it("original no lixo: repõe trashed=false e regista no audit_log só ids e nomes de campos", async () => {
    const d = deps();
    await runDriveInbox(d);
    const bytes = pdf();
    fake.addFile({ name: "analise-secreta.pdf", parents: [entrada()], bytes });
    await runDriveInbox(d);
    const doc = (
      await h.db.query<{ id: string; drive_file_id: string }>(
        "select id, drive_file_id from arquivo.document order by received_at desc limit 1",
      )
    ).rows[0]!;
    await runDriveInbox(d); // consome os eventos das escritas anteriores
    fake.setTrashed(doc.drive_file_id, true);
    const patches = fake.patches.length;
    const r = await runDriveInbox(d);
    expect(r.restored).toBe(1);
    expect(fake.files.get(doc.drive_file_id)!.trashed).toBe(false);
    expect(fake.patches.slice(patches)).toEqual([
      { id: doc.drive_file_id, body: { trashed: false } },
    ]);
    const reg = await auditoria("restore_trashed_original");
    expect(reg).toHaveLength(1);
    expect(reg[0]).toEqual({ entity_id: doc.id, fields: ["trashed"], result: "ok" });
    // O original continua no mesmo sítio e a execução seguinte não volta a mexer-lhe.
    const depois = await runDriveInbox(d);
    expect(depois.restored).toBe(0);
  });

  it("ficheiro no lixo que não é um original conhecido não se repõe", async () => {
    const d = deps();
    await runDriveInbox(d);
    const alheio = fake.addFile({ name: "alheio.pdf", parents: [FAKE_DRIVE_ID], bytes: pdf() });
    await runDriveInbox(d);
    fake.setTrashed(alheio, true);
    const patches = fake.patches.length;
    const r = await runDriveInbox(d);
    expect(r.restored).toBe(0);
    expect(fake.patches.length).toBe(patches);
  });

  it("reposição que falha de forma permanente não bloqueia a Entrada nem o token; sai da fila quando passa a funcionar", async () => {
    const d = deps();
    await runDriveInbox(d);
    fake.addFile({ name: "r.pdf", parents: [entrada()], bytes: pdf() });
    await runDriveInbox(d);
    const doc = (
      await h.db.query<{ id: string; drive_file_id: string }>(
        "select id, drive_file_id from arquivo.document order by received_at desc limit 1",
      )
    ).rows[0]!;
    await runDriveInbox(d);
    const token = async () =>
      (await h.db.query<{ page_token: string }>("select page_token from sistema.drive_inbox_state"))
        .rows[0]!.page_token;
    fake.setTrashed(doc.drive_file_id, true);
    fake.patchStatus = 403;
    const antes = await token();
    const novo = fake.addFile({ name: "n.pdf", parents: [entrada()], bytes: pdf() });
    // O trash do ficheiro novo também leva 403: só nos interessa a ingestão (documento criado).
    const docs = await documentos();
    const r1 = await runDriveInbox(d);
    expect(r1.restoreFailed).toBe(1);
    expect(await documentos()).toBe(docs + 1);
    expect(Number(await token())).toBeGreaterThan(Number(antes));
    expect(fake.files.get(novo)).toBeDefined();
    expect((await auditoria("restore_trashed_original")).at(-1)).toMatchObject({ result: "error" });
    const fila = await h.db.query<{ state: string; attempts: number; error_code: string }>(
      "select state, attempts, error_code from sistema.drive_inbox_file where drive_file_id = $1",
      [doc.drive_file_id],
    );
    expect(fila.rows[0]).toMatchObject({ state: "restore", attempts: 1 });
    // Janela seguinte: continua a falhar (e a tentar), sem novo evento.
    expect((await runDriveInbox(d)).restoreFailed).toBe(1);
    // Passa a funcionar: repõe, sai da fila e fica auditado.
    fake.patchStatus = null;
    const ok = await runDriveInbox(d);
    expect(ok).toMatchObject({ restored: 1, restoreFailed: 0 });
    expect(fake.files.get(doc.drive_file_id)!.trashed).toBe(false);
    const reg = await auditoria("restore_trashed_original");
    expect(reg.at(-1)).toEqual({ entity_id: doc.id, fields: ["trashed"], result: "ok" });
    const depois = await h.db.query<{ state: string }>(
      "select state from sistema.drive_inbox_file where drive_file_id = $1",
      [doc.drive_file_id],
    );
    expect(depois.rows[0]!.state).toBe("restored");
    expect((await runDriveInbox(d)).restored).toBe(0);
  });

  async function originalNoLixo(d: ReturnType<typeof deps>) {
    await runDriveInbox(d);
    fake.addFile({ name: "l.pdf", parents: [entrada()], bytes: pdf() });
    await runDriveInbox(d);
    const doc = (
      await h.db.query<{ id: string; drive_file_id: string }>(
        "select id, drive_file_id from arquivo.document order by received_at desc limit 1",
      )
    ).rows[0]!;
    await runDriveInbox(d);
    fake.setTrashed(doc.drive_file_id, true);
    return doc;
  }
  const estadoFila = async (id: string) =>
    (
      await h.db.query<{ state: string; attempts: number }>(
        "select state, attempts from sistema.drive_inbox_file where drive_file_id = $1",
        [id],
      )
    ).rows[0]!;

  it("reposição que falha MAX_RESTORE_ATTEMPTS vezes seguidas fica 'failed', deixa de ser tentada e vê-se no get_status", async () => {
    const d = deps();
    const doc = await originalNoLixo(d);
    fake.patchStatus = 403;
    for (let i = 1; i < MAX_RESTORE_ATTEMPTS; i++) {
      expect((await runDriveInbox(d)).restoreFailed).toBe(1);
      expect(await estadoFila(doc.drive_file_id)).toEqual({ state: "restore", attempts: i });
    }
    expect((await runDriveInbox(d)).restoreFailed).toBe(1);
    expect(await estadoFila(doc.drive_file_id)).toEqual({
      state: "failed",
      attempts: MAX_RESTORE_ATTEMPTS,
    });
    expect((await getStatus(h.db, {}, new Date())).drive_inbox).toEqual({ restore_failed: 1 });
    // Esgotado: já não se repete, mesmo que o Drive volte a funcionar.
    fake.patchStatus = null;
    const patches = fake.patches.length;
    expect(await runDriveInbox(d)).toMatchObject({ restored: 0, restoreFailed: 0 });
    expect(fake.patches.length).toBe(patches);
    expect(await estadoFila(doc.drive_file_id)).toMatchObject({ state: "failed" });
  });

  it("respeita o shouldStop nas reposições: nada se repõe e o original continua na fila", async () => {
    const d = deps({ shouldStop: () => true });
    const doc = await originalNoLixo(deps());
    const patches = fake.patches.length;
    const r = await runDriveInbox(d);
    expect(r).toMatchObject({ restored: 0, restoreFailed: 0 });
    expect(fake.patches.length).toBe(patches);
    expect(await estadoFila(doc.drive_file_id)).toEqual({ state: "restore", attempts: 0 });
  });

  it("limita as reposições por execução: o resto fica na fila para a janela seguinte", async () => {
    const d = deps();
    await runDriveInbox(d);
    const ids = Array.from({ length: MAX_RESTORES_PER_RUN + 2 }, (_, i) => `sem-documento-${i}`);
    await h.db.query(
      "insert into sistema.drive_inbox_file (drive_file_id, state) select unnest($1::text[]), 'restore'",
      [ids],
    );
    // Sem documento conhecido, cada uma passa a 'gone' (um UPDATE por item tratado).
    await runDriveInbox(d);
    const fila = async (estado: string) =>
      (
        await h.db.query<{ n: number }>(
          "select count(*)::int as n from sistema.drive_inbox_file where drive_file_id = any($1::text[]) and state = $2",
          [ids, estado],
        )
      ).rows[0]!.n;
    expect(await fila("gone")).toBe(MAX_RESTORES_PER_RUN);
    expect(await fila("restore")).toBe(2);
    await runDriveInbox(d);
    expect(await fila("restore")).toBe(0);
  });

  it("ficheiro nativo do Google: falha logo (tentativas esgotadas), sem download", async () => {
    const d = deps();
    await runDriveInbox(d);
    const id = fake.addFile({
      name: "folha",
      parents: [entrada()],
      bytes: Buffer.alloc(0),
      mimeType: "application/vnd.google-apps.spreadsheet",
    });
    const download = vi.spyOn(d.inbox, "download");
    const r = await runDriveInbox(d);
    expect(r).toMatchObject({ failed: 1, pending: 0 });
    expect(download).not.toHaveBeenCalled();
    const f = await h.db.query<{ attempts: number }>(
      "select attempts from sistema.drive_inbox_file where drive_file_id = $1",
      [id],
    );
    expect(f.rows[0]!.attempts).toBe(MAX_INBOX_ATTEMPTS);
  });

  it("token inválido (400 invalidPageToken) também recomeça pela listagem", async () => {
    const d = deps();
    await runDriveInbox(d);
    const id = fake.addFile({ name: "t4.pdf", parents: [entrada()], bytes: pdf() });
    fake.expireTokens = true;
    fake.expireStatus = 400;
    const r = await runDriveInbox(d);
    expect(r).toMatchObject({ restarted: true, ingested: 1 });
    expect(fake.files.get(id)!.trashed).toBe(true);
  });

  it("duas execuções em paralelo: a segunda fica 'locked'", async () => {
    const d = deps();
    await runDriveInbox(d);
    fake.addFile({ name: "p.pdf", parents: [entrada()], bytes: pdf() });
    const [a, b] = await Promise.all([runDriveInbox(d), runDriveInbox(d)]);
    expect([a.status, b.status].sort()).toEqual(["done", "locked"]);
  });
});
