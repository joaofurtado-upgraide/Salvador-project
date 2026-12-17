import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import { loadConfig } from "../../src/config.js";
import { assertBackupConfig, backupJobDeps, backupSettings } from "../../src/ops/backup-config.js";

const k = () => randomBytes(32).toString("base64");
const completa = (): Record<string, string> => ({
  BACKUP_DATABASE_URL: "postgres://dono:x@localhost:5432/db",
  BACKUP_ENCRYPTION_KEY: k(),
  BACKUP_S3_ENDPOINT: "http://localhost:9000",
  BACKUP_S3_BUCKET: "backups",
  BACKUP_S3_REGION: "auto",
  BACKUP_S3_ACCESS_KEY_ID: "id",
  BACKUP_S3_SECRET_ACCESS_KEY: "segredo",
});

describe("configuração dos backups", () => {
  it("sem variáveis BACKUP_*: por configurar", () => {
    const c = loadConfig({});
    expect(backupSettings(c)).toBeNull();
  });

  it("completa: devolve as definições", () => {
    const c = loadConfig(completa());
    const s = backupSettings(c);
    expect(s?.key.length).toBe(32);
    expect(s?.databaseUrl).toContain("postgres://");
  });

  it("o restauro só precisa do bucket e da chave (sem BACKUP_DATABASE_URL)", () => {
    const c = loadConfig({ ...completa(), BACKUP_DATABASE_URL: undefined });
    expect(backupSettings(c)?.databaseUrl).toBeUndefined();
    expect(backupJobDeps(c)).toBeNull(); // o job de backup precisa dela
    expect(backupJobDeps(loadConfig(completa()))?.databaseUrl).toContain("postgres://");
    expect(() => loadConfig({ BACKUP_DATABASE_URL: "postgres://x" })).toThrow(/BACKUP_/);
  });

  it("parcial: recusa, a nomear a variável e sem valores", () => {
    const parcial = completa();
    delete parcial["BACKUP_S3_BUCKET"];
    let msg = "";
    try {
      loadConfig(parcial);
    } catch (e) {
      msg = (e as Error).message;
    }
    expect(msg).toMatch(/BACKUP_ENCRYPTION_KEY/);
    expect(msg).not.toContain("segredo");
  });

  it("chave que não tem 32 bytes em base64 é recusada", () => {
    expect(() => loadConfig({ ...completa(), BACKUP_ENCRYPTION_KEY: "curta" })).toThrow(
      /BACKUP_ENCRYPTION_KEY/,
    );
  });

  it("BACKUP_ENCRYPTION_KEY igual a TOKEN_ENCRYPTION_KEY impede o arranque", () => {
    const igual = k();
    expect(() =>
      loadConfig({ ...completa(), BACKUP_ENCRYPTION_KEY: igual, TOKEN_ENCRYPTION_KEY: igual }),
    ).toThrow(/BACKUP_ENCRYPTION_KEY/);
    expect(() => loadConfig({ ...completa(), TOKEN_ENCRYPTION_KEY: k() })).not.toThrow();
  });

  it("production sem backups não arranca; staging arranca", () => {
    expect(() => assertBackupConfig(loadConfig({ NODE_ENV: "production" }))).toThrow(
      /BACKUP_ENCRYPTION_KEY/,
    );
    expect(() => assertBackupConfig(loadConfig({ NODE_ENV: "staging" }))).not.toThrow();
    expect(() =>
      assertBackupConfig(loadConfig({ NODE_ENV: "production", ...completa() })),
    ).not.toThrow();
  });
});
