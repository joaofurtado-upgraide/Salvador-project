import { generateKeyPairSync } from "node:crypto";
import { describe, expect, it } from "vitest";
import { loadConfig } from "../../src/config.js";
import { createDriveInbox, createOriginalStore, assertStoreConfig } from "../../src/store/index.js";
import { MemoryOriginalStore } from "../../src/store/memory.js";
import { S3OriginalStore } from "../../src/store/s3.js";
import { DriveInbox } from "../../src/store/drive-inbox.js";
import { DriveOriginalStore, parseServiceAccount } from "../../src/store/drive.js";

const s3 = {
  S3_ENDPOINT: "http://localhost:9000",
  S3_BUCKET: "b",
  S3_REGION: "eu",
  S3_ACCESS_KEY_ID: "k",
  S3_SECRET_ACCESS_KEY: "s",
};
const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const conta = JSON.stringify({
  client_email: "sa@projeto.iam.gserviceaccount.com",
  private_key: privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
});
const drive = { GOOGLE_SERVICE_ACCOUNT_JSON: conta, DRIVE_SHARED_DRIVE_ID: "0Aabc" };

describe("fábrica do OriginalStore e verificação de arranque", () => {
  it("em development/test, sem ORIGINAL_STORE, não exige nada; memory é aceite", () => {
    for (const NODE_ENV of ["development", "test"]) {
      expect(() => assertStoreConfig(loadConfig({ NODE_ENV }))).not.toThrow();
      expect(
        createOriginalStore(loadConfig({ NODE_ENV, ORIGINAL_STORE: "memory" })),
      ).toBeInstanceOf(MemoryOriginalStore);
    }
  });

  it("em staging/production recusa sem ORIGINAL_STORE e recusa memory", () => {
    for (const NODE_ENV of ["staging", "production"]) {
      expect(() => assertStoreConfig(loadConfig({ NODE_ENV }))).toThrow(/ORIGINAL_STORE/);
      expect(() => assertStoreConfig(loadConfig({ NODE_ENV, ORIGINAL_STORE: "memory" }))).toThrow(
        /memory/,
      );
      expect(() => createOriginalStore(loadConfig({ NODE_ENV, ORIGINAL_STORE: "memory" }))).toThrow(
        /memory/,
      );
    }
  });

  it("s3 incompleto nomeia as variáveis em falta, sem valores", () => {
    const resto: Record<string, string> = { ...s3 };
    delete resto["S3_BUCKET"];
    delete resto["S3_REGION"];
    const cfg = loadConfig({ NODE_ENV: "staging", ORIGINAL_STORE: "s3", ...resto });
    expect(() => assertStoreConfig(cfg)).toThrow(/S3_BUCKET, S3_REGION/);
    try {
      assertStoreConfig(cfg);
    } catch (e) {
      expect((e as Error).message).not.toContain("localhost");
    }
  });

  it("s3 completo cria o driver s3", () => {
    const cfg = loadConfig({ NODE_ENV: "staging", ORIGINAL_STORE: "s3", ...s3 });
    expect(createOriginalStore(cfg)).toBeInstanceOf(S3OriginalStore);
  });

  it("drive incompleto ou com JSON inválido recusa sem mostrar o valor", () => {
    expect(() =>
      assertStoreConfig(loadConfig({ NODE_ENV: "production", ORIGINAL_STORE: "drive" })),
    ).toThrow(/GOOGLE_SERVICE_ACCOUNT_JSON, DRIVE_SHARED_DRIVE_ID/);
    const mau = loadConfig({
      NODE_ENV: "production",
      ORIGINAL_STORE: "drive",
      GOOGLE_SERVICE_ACCOUNT_JSON: "segredo-que-nao-e-json",
      DRIVE_SHARED_DRIVE_ID: "0A",
    });
    try {
      assertStoreConfig(mau);
      expect.unreachable();
    } catch (e) {
      expect((e as Error).message).toMatch(/GOOGLE_SERVICE_ACCOUNT_JSON/);
      expect((e as Error).message).not.toContain("segredo");
    }
  });

  it("drive completo (JSON em claro ou base64, com ou sem DRIVE_IMPERSONATE) cria o driver drive", () => {
    for (const json of [conta, Buffer.from(conta).toString("base64")]) {
      const cfg = loadConfig({
        NODE_ENV: "production",
        ORIGINAL_STORE: "drive",
        GOOGLE_SERVICE_ACCOUNT_JSON: json,
        DRIVE_SHARED_DRIVE_ID: "0A",
        DRIVE_IMPERSONATE: "alguem@exemplo.pt",
      });
      expect(createOriginalStore(cfg)).toBeInstanceOf(DriveOriginalStore);
    }
    expect(
      parseServiceAccount(Buffer.from(drive.GOOGLE_SERVICE_ACCOUNT_JSON).toString("base64")),
    ).toMatchObject({ client_email: "sa@projeto.iam.gserviceaccount.com" });
  });
});

describe("createDriveInbox", () => {
  it("só existe com ORIGINAL_STORE=drive; nos outros drivers devolve null", () => {
    expect(createDriveInbox(loadConfig({ NODE_ENV: "test", ORIGINAL_STORE: "memory" }))).toBeNull();
    expect(
      createDriveInbox(loadConfig({ NODE_ENV: "test", ...s3, ORIGINAL_STORE: "s3" })),
    ).toBeNull();
    expect(createDriveInbox(loadConfig({ NODE_ENV: "test" }))).toBeNull();
    expect(
      createDriveInbox(loadConfig({ NODE_ENV: "test", ...drive, ORIGINAL_STORE: "drive" })),
    ).toBeInstanceOf(DriveInbox);
  });
});
