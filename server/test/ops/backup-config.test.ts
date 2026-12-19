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

  it("BACKUP_PG_DUMP_PATH é opcional, fica fora do conjunto BACKUP_* e chega às definições e ao job", () => {
    const sem = loadConfig(completa());
    expect(backupSettings(sem)?.pgDumpPath).toBeUndefined();
    expect(backupJobDeps(sem)).not.toHaveProperty("pgDumpPath");
    const com = loadConfig({ ...completa(), BACKUP_PG_DUMP_PATH: "/opt/pg/bin/pg_dump" });
    expect(backupSettings(com)?.pgDumpPath).toBe("/opt/pg/bin/pg_dump");
    expect(backupJobDeps(com)?.pgDumpPath).toBe("/opt/pg/bin/pg_dump");
    // Sozinha não conta como "backups configurados".
    expect(backupSettings(loadConfig({ BACKUP_PG_DUMP_PATH: "/x/pg_dump" }))).toBeNull();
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

describe("BACKUP_HEARTBEAT_URL", () => {
  it("é opcional e só aceita https", () => {
    expect(loadConfig({}).BACKUP_HEARTBEAT_URL).toBeUndefined();
    expect(
      loadConfig({ BACKUP_HEARTBEAT_URL: "https://hc-ping.com/abc" }).BACKUP_HEARTBEAT_URL,
    ).toBe("https://hc-ping.com/abc");
    expect(() => loadConfig({ BACKUP_HEARTBEAT_URL: "http://hc-ping.com/abc" })).toThrow(
      /BACKUP_HEARTBEAT_URL/,
    );
    expect(() => loadConfig({ BACKUP_HEARTBEAT_URL: "nao-e-url" })).toThrow(/BACKUP_HEARTBEAT_URL/);
  });

  it("a recusa não mostra o valor", () => {
    let msg = "";
    try {
      loadConfig({ BACKUP_HEARTBEAT_URL: "http://segredo.example/xyz" });
    } catch (e) {
      msg = (e as Error).message;
    }
    expect(msg).not.toContain("segredo.example");
  });

  it("não conta como variável do conjunto BACKUP_*", () => {
    const c = loadConfig({ BACKUP_HEARTBEAT_URL: "https://hc-ping.com/abc" });
    expect(backupSettings(c)).toBeNull();
  });

  it("backupJobDeps leva o URL do ping quando há configuração", () => {
    const c = loadConfig({ ...completa(), BACKUP_HEARTBEAT_URL: "https://hc-ping.com/abc" });
    expect(backupJobDeps(c)?.heartbeatUrl).toBe("https://hc-ping.com/abc");
    expect(backupJobDeps(loadConfig(completa()))?.heartbeatUrl).toBeUndefined();
  });
});
