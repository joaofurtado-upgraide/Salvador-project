// Configuração dos backups a partir das variáveis de ambiente (BACKUP_*).
import type { Config } from "../config.js";
import { OperatorError } from "../domain/errors.js";
import { BACKUP_RESTORE_VARS, BACKUP_VARS } from "./backup-vars.js";
import { parseBackupKey } from "./backup-crypto.js";
import { S3BackupStore, type BackupStore } from "./backup-store.js";

export interface BackupSettings {
  /** Só o backup precisa dela; o restauro não. */
  databaseUrl: string | undefined;
  key: Buffer;
  store: BackupStore;
  /** BACKUP_PG_DUMP_PATH: caminho do `pg_dump`, se não estiver no PATH. */
  pgDumpPath?: string;
}

/** null = backups por configurar. A coerência (tudo ou nada, chaves distintas) já é validada em loadConfig. */
export function backupSettings(config: Config): BackupSettings | null {
  if (BACKUP_RESTORE_VARS.every((v) => config[v] === undefined)) return null;
  return {
    databaseUrl: config.BACKUP_DATABASE_URL,
    ...(config.BACKUP_PG_DUMP_PATH ? { pgDumpPath: config.BACKUP_PG_DUMP_PATH } : {}),
    key: parseBackupKey(config.BACKUP_ENCRYPTION_KEY),
    store: new S3BackupStore({
      endpoint: config.BACKUP_S3_ENDPOINT!,
      bucket: config.BACKUP_S3_BUCKET!,
      region: config.BACKUP_S3_REGION!,
      accessKeyId: config.BACKUP_S3_ACCESS_KEY_ID!,
      secretAccessKey: config.BACKUP_S3_SECRET_ACCESS_KEY!,
    }),
  };
}

/** Em production, backups por configurar impedem o arranque do `jobs`; em staging não. */
export function assertBackupConfig(config: Config): void {
  if (config.NODE_ENV !== "production") return;
  const faltam = BACKUP_VARS.filter((v) => config[v] === undefined);
  if (faltam.length > 0) {
    throw new OperatorError(
      `Em production os backups são obrigatórios. Faltam variáveis de ambiente: ${faltam.join(", ")}.`,
    );
  }
}

/** Dependências do job de backup; null se faltar a configuração (inclui `BACKUP_DATABASE_URL`). */
export function backupJobDeps(config: Config): {
  databaseUrl: string;
  key: Buffer;
  store: BackupStore;
  pgDumpPath?: string;
  heartbeatUrl?: string;
} | null {
  const s = backupSettings(config);
  if (!s || s.databaseUrl === undefined) return null;
  return {
    databaseUrl: s.databaseUrl,
    key: s.key,
    store: s.store,
    ...(s.pgDumpPath ? { pgDumpPath: s.pgDumpPath } : {}),
    ...(config.BACKUP_HEARTBEAT_URL ? { heartbeatUrl: config.BACKUP_HEARTBEAT_URL } : {}),
  };
}
