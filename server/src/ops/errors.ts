// Erros dos backups: `code` estável e mensagem sem dados (nunca o conteúdo de um dump).
export type BackupErrorCode =
  | "pg_tool_not_found"
  | "pg_tool_version_unknown"
  | "pg_dump_version_too_old"
  | "pg_restore_version_too_old"
  | "pg_dump_failed"
  | "pg_restore_failed"
  | "backup_upload_failed"
  | "backup_not_found"
  | "backup_store_failed"
  | "backup_db_unreachable"
  | "restore_role_failed"
  | "restore_target_not_empty";

export class BackupError extends Error {
  readonly code: BackupErrorCode;
  constructor(code: BackupErrorCode, message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "BackupError";
    this.code = code;
  }
}
