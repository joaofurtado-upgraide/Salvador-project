import { createHash, randomBytes } from "node:crypto";
import { MinioContainer, type StartedMinioContainer } from "@testcontainers/minio";
import { S3Client, CreateBucketCommand } from "@aws-sdk/client-s3";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DriveOriginalStore, type DriveStoreOptions } from "../../src/store/drive.js";
import { MemoryOriginalStore } from "../../src/store/memory.js";
import { StoreError, type OriginalStore } from "../../src/store/original-store.js";
import { S3OriginalStore } from "../../src/store/s3.js";
import {
  FAKE_DRIVE_ID,
  FAKE_TOKEN,
  startFakeDrive,
  type FakeDrive,
} from "../helpers/fake-drive.js";

const sha = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");
const novo = (n = 64) => {
  const bytes = randomBytes(n);
  return { bytes: new Uint8Array(bytes), sha256: sha(bytes) };
};

function contrato(nome: string, criar: () => OriginalStore) {
  describe(`OriginalStore (${nome})`, () => {
    it("guarda e lê os mesmos bytes; stat devolve tamanho e hash", async () => {
      const store = criar();
      const o = novo(300);
      const r = await store.put({ ...o, mimeType: "application/pdf", year: 2026 });
      expect(r.key).toBeTruthy();
      expect(Buffer.from(await store.get(r.key)).equals(Buffer.from(o.bytes))).toBe(true);
      const s = await store.stat(r.key);
      expect(s?.sizeBytes).toBe(300);
      if (s?.sha256 !== undefined) expect(s.sha256).toBe(o.sha256);
    });

    it("put é idempotente por hash (mesma chave, mesmo noutro ano)", async () => {
      const store = criar();
      const o = novo();
      const a = await store.put({ ...o, mimeType: "image/jpeg", year: 2026 });
      const b = await store.put({ ...o, mimeType: "image/jpeg", year: 2025 });
      expect(b.key).toBe(a.key);
    });

    it("findBySha256 encontra o guardado e devolve null para o desconhecido", async () => {
      const store = criar();
      const o = novo();
      expect(await store.findBySha256(o.sha256)).toBeNull();
      const r = await store.put({ ...o, mimeType: "application/pdf", year: 2026 });
      expect(await store.findBySha256(o.sha256)).toBe(r.key);
      expect(await store.findBySha256(novo().sha256)).toBeNull();
    });

    it("stat de chave inexistente devolve null; get lança store_not_found", async () => {
      const store = criar();
      const o = novo();
      const r = await store.put({ ...o, mimeType: "application/pdf", year: 2026 });
      const falsa = r.key.slice(0, -4) + (r.key.endsWith("aaaa") ? "bbbb" : "aaaa");
      expect(await store.stat(falsa)).toBeNull();
      await expect(store.get(falsa)).rejects.toMatchObject({ code: "store_not_found" });
    });

    it("link devolve um URL", async () => {
      const store = criar();
      const r = await store.put({ ...novo(), mimeType: "application/pdf", year: 2026 });
      const l = await store.link(r.key);
      expect(l.url.length).toBeGreaterThan(10);
    });

    it("recusa hash que não corresponde aos bytes ou mal formado", async () => {
      const store = criar();
      const o = novo();
      await expect(
        store.put({ ...o, sha256: novo().sha256, mimeType: "application/pdf", year: 2026 }),
      ).rejects.toMatchObject({ code: "store_sha256_mismatch" });
      await expect(
        store.put({ ...o, sha256: "ABC", mimeType: "application/pdf", year: 2026 }),
      ).rejects.toBeInstanceOf(StoreError);
      await expect(store.findBySha256("x")).rejects.toBeInstanceOf(StoreError);
    });

    it("recusa MIME com quebras de linha e originais acima de 25 MB", async () => {
      const store = criar();
      const o = novo();
      await expect(
        store.put({ ...o, mimeType: "application/pdf\r\nX-Evil: 1", year: 2026 }),
      ).rejects.toMatchObject({ code: "store_invalid_input" });
      const grande = new Uint8Array(25 * 1024 * 1024 + 1);
      await expect(
        store.put({ sha256: sha(grande), bytes: grande, mimeType: "application/pdf", year: 2026 }),
      ).rejects.toMatchObject({ code: "store_too_large" });
    });
  });
}

contrato("memory", () => new MemoryOriginalStore());

describe("S3 (MinIO)", () => {
  let minio: StartedMinioContainer;
  let client: S3Client;
  const bucket = "originais-teste";
  const make = (b = bucket) =>
    new S3OriginalStore({
      endpoint: minio.getConnectionUrl(),
      bucket: b,
      region: "us-east-1",
      accessKeyId: minio.getUsername(),
      secretAccessKey: minio.getPassword(),
    });

  beforeAll(async () => {
    minio = await new MinioContainer(
      "ghcr.io/coollabsio/minio:RELEASE.2025-10-15T17-29-55Z",
    ).start();
    client = new S3Client({
      endpoint: minio.getConnectionUrl(),
      region: "us-east-1",
      forcePathStyle: true,
      credentials: { accessKeyId: minio.getUsername(), secretAccessKey: minio.getPassword() },
    });
    await client.send(new CreateBucketCommand({ Bucket: bucket }));
  });
  afterAll(async () => {
    client?.destroy();
    await minio?.stop();
  });

  contrato("s3", () => make());

  it("usa a chave originais/AAAA/<sha256> e um URL pré-assinado de 15 minutos", async () => {
    const store = make();
    const o = novo();
    const antes = Date.now();
    const r = await store.put({ ...o, mimeType: "application/pdf", year: 2026 });
    expect(r.key).toBe(`originais/2026/${o.sha256}`);
    const l = await store.link(r.key);
    expect(l.expiresAt!.getTime() - antes).toBeGreaterThan(14 * 60_000);
    expect(l.expiresAt!.getTime() - antes).toBeLessThan(16 * 60_000);
    expect(l.url).toContain("X-Amz-Signature=");
    expect(l.url).toContain("X-Amz-Expires=900");
    const resp = await fetch(l.url);
    expect(Buffer.from(await resp.arrayBuffer()).equals(Buffer.from(o.bytes))).toBe(true);
  });
});

describe("Drive (servidor falso)", () => {
  let fake: FakeDrive;
  beforeAll(async () => {
    fake = await startFakeDrive();
  });
  afterAll(async () => {
    await fake.close();
  });
  const make = (extra: Partial<DriveStoreOptions> = {}, f: FakeDrive = fake) =>
    new DriveOriginalStore({
      sharedDriveId: f === fake ? FAKE_DRIVE_ID : "d'r\\ive",
      getAccessToken: () => Promise.resolve(FAKE_TOKEN),
      apiBase: `${f.url}/drive/v3`,
      uploadBase: `${f.url}/upload/drive/v3`,
      ...extra,
    });

  contrato("drive", () => make());

  it("grava em Originais/AAAA com appProperties, devolve ids e link sem chamar a API", async () => {
    const store = make();
    const o = novo(500);
    const r = await store.put({
      ...o,
      mimeType: "application/pdf",
      year: 2026,
      appProperties: { hh_document_id: "doc-1" },
    });
    const f = fake.files.get(r.key)!;
    expect(f.appProperties).toEqual({ hh_sha256: o.sha256, hh_document_id: "doc-1" });
    expect(f.mimeType).toBe("application/pdf");
    expect(f.bytes.equals(Buffer.from(o.bytes))).toBe(true);
    const ano = fake.files.get(f.parents[0]!)!;
    expect(ano.name).toBe("2026");
    const raiz = fake.files.get(ano.parents[0]!)!;
    expect(raiz.name).toBe("Originais");
    expect(raiz.parents).toEqual([FAKE_DRIVE_ID]);
    expect(r.driveFileId).toBe(r.key);
    expect(r.driveRevisionId).toBe("r1");
    expect(r.webViewLink).toContain(r.key);
    // O nome do ficheiro no Drive não revela nada: é o hash.
    expect(f.name).toBe(o.sha256);

    const antes = fake.requests.length;
    const l = await store.link(r.key);
    expect(l.url).toContain(r.key);
    expect(fake.requests.length).toBe(antes);
  });

  it("não duplica pastas nem ficheiros", async () => {
    const store = make();
    await store.put({ ...novo(), mimeType: "image/jpeg", year: 2031 });
    await store.put({ ...novo(), mimeType: "image/jpeg", year: 2031 });
    const pastas = [...fake.files.values()].filter(
      (f) => f.mimeType === "application/vnd.google-apps.folder",
    );
    expect(pastas.filter((p) => p.name === "Originais")).toHaveLength(1);
    expect(pastas.filter((p) => p.name === "2031")).toHaveLength(1);
    const o = novo();
    await store.put({ ...o, mimeType: "image/jpeg", year: 2031 });
    await store.put({ ...o, mimeType: "image/jpeg", year: 2031 });
    expect([...fake.files.values()].filter((f) => f.name === o.sha256)).toHaveLength(1);
  });

  it("após store_checksum_mismatch o ficheiro corrompido não conta: findBySha256 ignora-o e o put seguinte grava um bom", async () => {
    const store = make();
    const o = novo();
    fake.corruptChecksum = true;
    try {
      await expect(
        store.put({ ...o, mimeType: "application/pdf", year: 2026 }),
      ).rejects.toMatchObject({ code: "store_checksum_mismatch" });
    } finally {
      fake.corruptChecksum = false;
    }
    expect(await store.findBySha256(o.sha256)).toBeNull();
    const r = await store.put({ ...o, mimeType: "application/pdf", year: 2026 });
    expect(fake.files.get(r.key)!.corrupt).toBeFalsy();
    expect(await store.findBySha256(o.sha256)).toBe(r.key);
  });

  it("usa multipart até 5 MB e upload retomável acima, com os mesmos bytes", async () => {
    const store = make();
    const limite = novo(5 * 1024 * 1024);
    const grande = novo(5 * 1024 * 1024 + 1);
    const antes = fake.uploads.length;
    const a = await store.put({ ...limite, mimeType: "application/pdf", year: 2026 });
    const b = await store.put({ ...grande, mimeType: "application/pdf", year: 2026 });
    expect(fake.uploads.slice(antes)).toEqual(["multipart", "resumable"]);
    expect(fake.files.get(a.key)!.bytes.length).toBe(limite.bytes.length);
    expect(fake.files.get(b.key)!.bytes.equals(Buffer.from(grande.bytes))).toBe(true);
    expect(fake.files.get(b.key)!.appProperties["hh_sha256"]).toBe(grande.sha256);
    expect(b.driveRevisionId).toBe("r1");
  });

  it("repete uma vez os GET em 503 e falha com código estável se persistir", async () => {
    const store = make();
    const o = novo();
    fake.failNext = { count: 1, status: 503 };
    expect(await store.findBySha256(o.sha256)).toBeNull();
    fake.failNext = { count: 2, status: 503 };
    await expect(store.findBySha256(o.sha256)).rejects.toMatchObject({
      code: "store_request_failed",
    });
    fake.failNext = { count: 0, status: 503 };
  });

  it("dá store_timeout se o Drive não responde", async () => {
    const lento = await startFakeDrive();
    try {
      lento.hang = true;
      const store = make({ metadataTimeoutMs: 50 }, lento);
      await expect(store.findBySha256(novo().sha256)).rejects.toMatchObject({
        code: "store_timeout",
      });
    } finally {
      await lento.close();
    }
  });

  it("puts concorrentes não duplicam pastas nem ficheiros", async () => {
    const store = make();
    const o = novo();
    await Promise.all(
      [2051, 2051, 2051].map((year) => store.put({ ...o, mimeType: "image/jpeg", year })),
    );
    await Promise.all(
      [novo(), novo(), novo()].map((x) => store.put({ ...x, mimeType: "image/jpeg", year: 2052 })),
    );
    const pastas = [...fake.files.values()].filter((f) => f.mimeType.endsWith("folder"));
    expect(pastas.filter((p) => p.name === "2052")).toHaveLength(1);
    expect(pastas.filter((p) => p.name === "Originais")).toHaveLength(1);
    expect([...fake.files.values()].filter((f) => f.name === o.sha256)).toHaveLength(1);
  });

  it("escapa aspas e barras invertidas nas pesquisas q", async () => {
    const estranho = await startFakeDrive("d'r\\ive");
    try {
      const store = make({}, estranho);
      const o = novo();
      await store.put({ ...o, mimeType: "image/jpeg", year: 2026 });
      await store.put({ ...novo(), mimeType: "image/jpeg", year: 2026 });
      const raiz = [...estranho.files.values()].find((f) => f.name === "Originais")!;
      expect(raiz.parents).toEqual(["d'r\\ive"]);
      expect([...estranho.files.values()].filter((f) => f.name === "Originais")).toHaveLength(1);
      expect(estranho.queries.some((q) => q.includes("'d\\'r\\\\ive' in parents"))).toBe(true);
      expect(estranho.violations).toEqual([]);
    } finally {
      await estranho.close();
    }
  });

  it("nunca apaga e cumpriu cabeçalhos e supportsAllDrives em todos os pedidos", async () => {
    const store = make();
    await store.put({ ...novo(), mimeType: "application/pdf", year: 2026 });
    expect(fake.requests.length).toBeGreaterThan(0);
    expect(fake.requests.some((r) => r.method === "DELETE")).toBe(false);
    expect(fake.violations).toEqual([]);
  });
});
