// Backup diário: pg_dump (formato custom) -> AES-256-GCM em streaming -> bucket de backups.
// Só se registam o tamanho, a duração e códigos de erro; nunca o conteúdo do dump.
import { createWriteStream } from "node:fs";
import { mkdtemp, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { pipeline } from "node:stream/promises";
import pg from "pg";
import { loadConfig } from "../config.js";
import { OperatorError } from "../domain/errors.js";
import { lisbonDay } from "../domain/time.js";
import { errorCode, log } from "../log.js";
import { backupSettings } from "./backup-config.js";
import { encryptStream } from "./backup-crypto.js";
import type { BackupStore } from "./backup-store.js";
import { BackupError } from "./errors.js";
import { createPgTools, type PgTools } from "./pg-tools.js";
import { backupKey, BACKUP_PREFIX, selectRetention } from "./retention.js";

export interface BackupDeps {
  databaseUrl: string;
  key: Buffer;
  store: BackupStore;
  pg?: PgTools;
  /** Caminho do `pg_dump` (BACKUP_PG_DUMP_PATH); omissão: no PATH. */
  pgDumpPath?: string | undefined;
  now?: Date;
  /** Pasta dos ficheiros temporários (só texto cifrado); omissão: a temporária do sistema. */
  tmpDir?: string;
}

export interface BackupResult {
  key: string;
  size_bytes: number;
  duration_ms: number;
  removed: number;
}

/** Versão principal do servidor (ex.: 18). */
export async function serverMajor(url: string): Promise<number> {
  const client = new pg.Client({ connectionString: url });
  try {
    await client.connect();
  } catch (erro) {
    throw new BackupError("backup_db_unreachable", "Não foi possível ligar à base de dados.", {
      cause: erro,
    });
  }
  client.on("error", () => undefined);
  try {
    const r = await client.query<{ v: string }>(
      "select current_setting('server_version_num') as v",
    );
    const major = Math.floor(Number(r.rows[0]!.v) / 10000);
    if (!Number.isInteger(major) || major < 1) {
      throw new BackupError("pg_tool_version_unknown", "Versão do servidor Postgres ilegível.");
    }
    return major;
  } finally {
    await client.end();
  }
}

/** O pg_dump tem de ser da mesma versão principal do servidor ou mais recente. */
export async function assertDumpVersion(tools: PgTools, url: string): Promise<void> {
  const [cliente, servidor] = await Promise.all([tools.dumpMajor(), serverMajor(url)]);
  if (cliente < servidor) {
    throw new BackupError(
      "pg_dump_version_too_old",
      `O pg_dump (${cliente}) é mais antigo do que o servidor (${servidor}).`,
    );
  }
}

export async function runBackupNow(deps: BackupDeps): Promise<BackupResult> {
  const inicio = Date.now();
  const tools = deps.pg ?? createPgTools(deps.pgDumpPath ? { dumpPath: deps.pgDumpPath } : {});
  await assertDumpVersion(tools, deps.databaseUrl);
  const dia = lisbonDay(deps.now ?? new Date());
  const key = backupKey(dia);
  const dir = await mkdtemp(join(deps.tmpDir ?? tmpdir(), "hh-backup-"));
  const ficheiro = join(dir, "dump.enc");
  try {
    const dump = tools.dump(deps.databaseUrl);
    try {
      await Promise.all([
        pipeline(
          dump.stream,
          encryptStream(deps.key),
          createWriteStream(ficheiro, { mode: 0o600 }),
        ),
        dump.done,
      ]);
    } catch (erro) {
      dump.stream.destroy();
      // Se o pg_dump falhou, o erro relevante é o dele, não o do fluxo truncado.
      const doPgDump = await dump.done.then(
        () => null,
        (e: unknown) => e,
      );
      throw doPgDump ?? erro;
    }
    const { size } = await stat(ficheiro);
    await deps.store.putFile(key, ficheiro, size);
    // Retenção: só depois do envio com sucesso; uma falha aqui não invalida o backup de hoje.
    let removed = 0;
    try {
      const { remove } = selectRetention(await deps.store.list(BACKUP_PREFIX));
      const apagar = remove.filter((k) => k !== key);
      await deps.store.delete(apagar);
      removed = apagar.length;
    } catch (erro) {
      log.warn("backup.retention_failed", { error_code: errorCode(erro) });
    }
    const duration_ms = Date.now() - inicio;
    log.info("backup.done", { size_bytes: size, duration_ms, count: removed });
    return { key, size_bytes: size, duration_ms, removed };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

// Execução manual (`pnpm ops:backup`): útil antes do primeiro dado real e para ensaiar o restauro.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  void (async () => {
    try {
      const settings = backupSettings(loadConfig());
      if (!settings) throw new OperatorError("Backups por configurar (variáveis BACKUP_*).");
      if (settings.databaseUrl === undefined) {
        throw new OperatorError("Falta a variável de ambiente BACKUP_DATABASE_URL.");
      }
      const r = await runBackupNow({ ...settings, databaseUrl: settings.databaseUrl });
      process.stdout.write(
        `Backup concluído: ${r.key} (${r.size_bytes} bytes, ${r.duration_ms} ms)\n`,
      );
    } catch (erro) {
      if (erro instanceof OperatorError) process.stderr.write(`${erro.message}\n`);
      log.error("backup.failed", { error_code: errorCode(erro) });
      process.exitCode = 1;
    }
  })();
}
