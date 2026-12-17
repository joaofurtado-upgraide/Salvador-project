// Nomes das variáveis de ambiente dos backups (partilhado entre config.ts e ops/).
export const BACKUP_VARS = [
  "BACKUP_DATABASE_URL",
  "BACKUP_ENCRYPTION_KEY",
  "BACKUP_S3_ENDPOINT",
  "BACKUP_S3_BUCKET",
  "BACKUP_S3_REGION",
  "BACKUP_S3_ACCESS_KEY_ID",
  "BACKUP_S3_SECRET_ACCESS_KEY",
] as const;

/** O que o restauro precisa (bucket e chave); `BACKUP_DATABASE_URL` só o backup a usa. */
export const BACKUP_RESTORE_VARS = BACKUP_VARS.filter((v) => v !== "BACKUP_DATABASE_URL");
