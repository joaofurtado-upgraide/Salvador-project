// Restauro: `pnpm ops:restore --file <chave> --target <DATABASE_URL>`.
// Descarrega, desencripta (bloco a bloco, autenticado) e corre pg_restore para uma base VAZIA.
import { pathToFileURL } from "node:url";
import { PassThrough } from "node:stream";
import { pipeline } from "node:stream/promises";
import pg from "pg";
import { loadConfig } from "../config.js";
import { OperatorError } from "../domain/errors.js";
import { errorCode, log } from "../log.js";
import { backupSettings } from "./backup-config.js";
import { decryptStream } from "./backup-crypto.js";
import type { BackupStore } from "./backup-store.js";
import { serverMajor } from "./backup.js";
import { BackupError } from "./errors.js";
import { createPgTools, type PgTools } from "./pg-tools.js";

export interface RestoreDeps {
  store: BackupStore;
  key: Buffer;
  pg?: PgTools;
}

/** A base de destino está vazia? (sem tabelas nem esquemas de utilizador; extensões não contam.) */
export async function targetIsEmpty(url: string): Promise<boolean> {
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    const r = await client.query(
      `select 1 from pg_class c join pg_namespace n on n.oid = c.relnamespace
        where n.nspname not in ('pg_catalog', 'information_schema', 'pg_toast', 'public')
          and n.nspname not like 'pg_temp%' and n.nspname not like 'pg_toast_temp%'
          and c.relkind in ('r', 'p', 'v', 'm', 'S')
        union all
        select 1 from pg_class c join pg_namespace n on n.oid = c.relnamespace
         where n.nspname = 'public' and c.relkind in ('r', 'p', 'v', 'm', 'S')
           and not exists (select 1 from pg_depend d where d.objid = c.oid and d.deptype = 'e')
        limit 1`,
    );
    return (r.rowCount ?? 0) === 0;
  } finally {
    await client.end();
  }
}

/**
 * O papel `hh_app` é global ao cluster e não vem no dump; sem ele os GRANT do `pg_restore` falham.
 * Cria-o (sem início de sessão, como a migração 0001) se ainda não existir. Idempotente.
 */
export async function ensureAppRole(url: string): Promise<void> {
  const client = new pg.Client({ connectionString: url });
  client.on("error", () => undefined);
  try {
    await client.connect();
    await client.query(
      `do $$ begin
         if not exists (select 1 from pg_roles where rolname = 'hh_app') then
           create role hh_app nologin;
         end if;
       end $$`,
    );
  } catch (erro) {
    throw new BackupError(
      "restore_role_failed",
      "Não foi possível garantir o papel hh_app no destino (precisa de permissão para criar papéis).",
      { cause: erro },
    );
  } finally {
    await client.end().catch(() => undefined);
  }
}

export async function restoreBackup(
  deps: RestoreDeps,
  file: string,
  targetUrl: string,
): Promise<{ duration_ms: number }> {
  const inicio = Date.now();
  const tools = deps.pg ?? createPgTools();
  const [cliente, servidor] = await Promise.all([tools.restoreMajor(), serverMajor(targetUrl)]);
  if (cliente < servidor) {
    throw new BackupError(
      "pg_restore_version_too_old",
      `O pg_restore (${cliente}) é mais antigo do que o servidor (${servidor}).`,
    );
  }
  if (!(await targetIsEmpty(targetUrl))) {
    throw new BackupError(
      "restore_target_not_empty",
      "A base de destino não está vazia: o restauro só corre para uma base vazia.",
    );
  }
  await ensureAppRole(targetUrl);
  const origem = await deps.store.getStream(file);
  // `pipeline` destrói a origem (ligação S3) se a desencriptação falhar, e propaga os erros da origem.
  const decifrado = new PassThrough();
  const leitura = pipeline(origem, decryptStream(deps.key), decifrado);
  leitura.catch(() => undefined); // o erro chega a quem consome `decifrado`
  await tools.restore(targetUrl, decifrado);
  await leitura;
  const duration_ms = Date.now() - inicio;
  log.info("restore.done", { duration_ms });
  return { duration_ms };
}

export function parseRestoreArgs(argv: string[]): { file: string; target: string } {
  let file: string | undefined;
  let target: string | undefined;
  for (let i = 0; i < argv.length; i += 2) {
    const nome = argv[i];
    const valor = argv[i + 1];
    if (valor === undefined) throw new OperatorError(`Falta o valor de ${nome}.`);
    if (nome === "--file") file = valor;
    else if (nome === "--target") target = valor;
    else throw new OperatorError(`Opção desconhecida: ${nome}`);
  }
  if (!file || !target) {
    throw new OperatorError("Uso: ops:restore --file <chave do backup> --target <DATABASE_URL>");
  }
  return { file, target };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  void (async () => {
    try {
      const { file, target } = parseRestoreArgs(process.argv.slice(2));
      const settings = backupSettings(loadConfig());
      if (!settings) throw new OperatorError("Backups por configurar (variáveis BACKUP_*).");
      await restoreBackup(settings, file, target);
      process.stdout.write("Restauro concluído.\n");
    } catch (erro) {
      if (erro instanceof OperatorError) process.stderr.write(`${erro.message}\n`);
      else if (erro instanceof BackupError) process.stderr.write(`Falhou: ${erro.code}\n`);
      log.error("restore.failed", { error_code: errorCode(erro) });
      process.exitCode = 1;
    }
  })();
}
