import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { runJobs } from "../src/jobs.js";
import { DriveOriginalStore, type DriveStoreOptions } from "../src/store/drive.js";
import { DriveInbox } from "../src/store/drive-inbox.js";
import { createMigratedDatabase, type TestDatabase } from "./helpers/db.js";
import { openAppDb } from "./helpers/domain.js";
import { FAKE_DRIVE_ID, FAKE_TOKEN, startFakeDrive, type FakeDrive } from "./helpers/fake-drive.js";

// Uma janela fora das horas de qualquer job diário: só os recorrentes correm.
const JANELA = new Date("2026-12-16T14:00:00Z");

describe("job drive_inbox", () => {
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
  const driveInbox = () => ({
    inbox: new DriveInbox(options()),
    store: new DriveOriginalStore(options()),
  });
  const linhas = async () =>
    (
      await h.db.query<{ status: string; error_code: string | null }>(
        "select status, error_code from sistema.job_run where job = 'drive_inbox' order by created_at",
      )
    ).rows;
  const pdf = () => Buffer.from(`%PDF-1.7\n${randomUUID()}\ntrailer\n<< /Size 2 >>\n%%EOF`);

  it("sem driveInbox (ORIGINAL_STORE diferente de drive) não corre nem deixa rasto", async () => {
    const r = await runJobs(h.db, JANELA, { reader: null });
    expect(r.map((x) => x.job)).not.toContain("drive_inbox");
    expect(await linhas()).toEqual([]);
    expect(fake.requests).toHaveLength(0);
  });

  it("janela sem nada para fazer não deixa rasto", async () => {
    const r = await runJobs(h.db, JANELA, { reader: null, driveInbox: driveInbox() });
    expect(r).toContainEqual({ job: "drive_inbox", result: "ok" });
    expect(await linhas()).toEqual([]);
  });

  it("corre antes do read_documents e regista ok quando ingere", async () => {
    fake.addFile({ name: "novo.pdf", parents: [fake.folderId("Entrada")!], bytes: pdf() });
    const r = await runJobs(h.db, JANELA, { reader: null, driveInbox: driveInbox() });
    const ordem = r.map((x) => x.job);
    expect(ordem.indexOf("drive_inbox")).toBeGreaterThanOrEqual(0);
    expect(ordem.indexOf("drive_inbox")).toBeLessThan(ordem.indexOf("read_documents"));
    expect(await linhas()).toEqual([{ status: "ok", error_code: null }]);
    const docs = await h.db.query("select 1 from arquivo.document where origin = 'drive'");
    expect(docs.rowCount).toBe(1);
  });

  it("ficheiro que falha marca a janela com erro inbox_file_failed, sem dados no código", async () => {
    fake.addFile({
      name: "nao-suportado.txt",
      parents: [fake.folderId("Entrada")!],
      bytes: Buffer.from("texto simples"),
      mimeType: "text/plain",
    });
    await runJobs(h.db, JANELA, { reader: null, driveInbox: driveInbox() });
    expect((await linhas()).at(-1)).toEqual({ status: "error", error_code: "inbox_file_failed" });
  });

  it("um erro do Drive regista error com o código estável e o job falha, mas a leitura corre na mesma", async () => {
    fake.failNext = { count: 50, status: 503 };
    await expect(
      runJobs(h.db, JANELA, { reader: null, driveInbox: driveInbox() }),
    ).rejects.toMatchObject({ code: "store_request_failed" });
    fake.failNext = { count: 0, status: 503 };
    expect((await linhas()).at(-1)).toEqual({
      status: "error",
      error_code: "store_request_failed",
    });
    const leitura = await h.db.query("select 1 from sistema.job_run where job = 'read_documents'");
    expect(leitura.rowCount).toBeGreaterThan(0);
  });
});
