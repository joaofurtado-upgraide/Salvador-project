import { randomBytes } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CreateBucketCommand, S3Client } from "@aws-sdk/client-s3";
import { MinioContainer, type StartedMinioContainer } from "@testcontainers/minio";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { MemoryBackupStore, S3BackupStore, type BackupStore } from "../../src/ops/backup-store.js";

async function ler(store: BackupStore, key: string): Promise<Buffer> {
  const partes: Buffer[] = [];
  for await (const p of await store.getStream(key)) partes.push(p as Buffer);
  return Buffer.concat(partes);
}

function contrato(nome: string, criar: () => BackupStore) {
  describe(`BackupStore (${nome})`, () => {
    it("envia, lê, lista por prefixo e apaga", async () => {
      const store = criar();
      const dir = await mkdtemp(join(tmpdir(), "hh-teste-"));
      try {
        const dados = randomBytes(300_000);
        const f = join(dir, "x");
        await writeFile(f, dados);
        await store.putFile("backups/2026/12/01.dump.enc", f, dados.length);
        await store.putFile("backups/2026/12/02.dump.enc", f, dados.length);
        await store.putFile("outro/x", f, dados.length);
        expect((await ler(store, "backups/2026/12/01.dump.enc")).equals(dados)).toBe(true);
        expect(await store.list("backups/")).toEqual([
          "backups/2026/12/01.dump.enc",
          "backups/2026/12/02.dump.enc",
        ]);
        await store.delete(["backups/2026/12/01.dump.enc"]);
        expect(await store.list("backups/")).toEqual(["backups/2026/12/02.dump.enc"]);
        await expect(store.getStream("backups/nao-existe")).rejects.toMatchObject({
          code: "backup_not_found",
        });
      } finally {
        await rm(dir, { recursive: true, force: true });
      }
    });
  });
}

contrato("memória", () => new MemoryBackupStore());

describe("S3 (MinIO)", () => {
  let minio: StartedMinioContainer;
  const bucket = "backups-teste";
  beforeAll(async () => {
    minio = await new MinioContainer(
      "ghcr.io/coollabsio/minio:RELEASE.2025-10-15T17-29-55Z",
    ).start();
    const client = new S3Client({
      endpoint: minio.getConnectionUrl(),
      region: "us-east-1",
      forcePathStyle: true,
      credentials: { accessKeyId: minio.getUsername(), secretAccessKey: minio.getPassword() },
    });
    await client.send(new CreateBucketCommand({ Bucket: bucket }));
    client.destroy();
  });
  afterAll(async () => {
    await minio?.stop();
  });
  contrato(
    "s3",
    () =>
      new S3BackupStore({
        endpoint: minio.getConnectionUrl(),
        bucket,
        region: "us-east-1",
        accessKeyId: minio.getUsername(),
        secretAccessKey: minio.getPassword(),
      }),
  );
});
