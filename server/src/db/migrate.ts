import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { OperatorError } from "../domain/errors.js";
import { errorCode, log } from "../log.js";

export const MIGRATIONS_DIR = fileURLToPath(new URL("../../migrations/", import.meta.url));

// Chave arbitrária do advisory lock que serializa execuções concorrentes do runner.
const LOCK_KEY = 727_001;
const NOME_VALIDO = /^(\d+)_[a-z0-9_]+\.sql$/;

interface Migracao {
  version: string;
  file: string;
  sql: string;
  checksum: string;
}

export interface MigrateOptions {
  /** Pasta das migrações; por omissão `server/migrations`. */
  dir?: string;
}

export interface MigrateResult {
  /** Versões aplicadas nesta execução, por ordem. */
  applied: string[];
}

async function lerMigracoes(dir: string): Promise<Migracao[]> {
  const ficheiros = (await readdir(dir)).filter((f) => f.endsWith(".sql"));
  const migracoes: Migracao[] = [];
  for (const file of ficheiros) {
    const m = NOME_VALIDO.exec(file);
    if (!m) throw new OperatorError(`Nome de migração inválido: ${file}`);
    const sql = await readFile(`${dir}/${file}`, "utf8");
    migracoes.push({
      version: file.replace(/\.sql$/, ""),
      file,
      sql,
      checksum: createHash("sha256").update(sql).digest("hex"),
    });
  }
  const numero = (f: string): number => Number(NOME_VALIDO.exec(f)?.[1]);
  migracoes.sort((a, b) => numero(a.file) - numero(b.file));
  return migracoes;
}

/**
 * Aplica as migrações novas, cada uma numa transação, por ordem do prefixo numérico.
 * Falha, sem aplicar nada, se uma migração já aplicada tiver mudado (checksum SHA-256).
 */
export async function migrate(
  databaseUrl: string,
  options: MigrateOptions = {},
): Promise<MigrateResult> {
  const migracoes = await lerMigracoes(options.dir ?? MIGRATIONS_DIR);
  const client = new pg.Client({ connectionString: databaseUrl });
  await client.connect();
  try {
    await client.query("select pg_advisory_lock($1)", [LOCK_KEY]);
    await client.query(`
      create schema if not exists sistema;
      create table if not exists sistema.schema_migration (
        version text primary key,
        checksum text not null,
        applied_at timestamptz not null default now()
      );
    `);

    const aplicadas = new Map<string, string>();
    const r = await client.query<{ version: string; checksum: string }>(
      "select version, checksum from sistema.schema_migration",
    );
    for (const linha of r.rows) aplicadas.set(linha.version, linha.checksum);

    for (const m of migracoes) {
      const checksum = aplicadas.get(m.version);
      if (checksum !== undefined && checksum !== m.checksum) {
        throw new OperatorError(
          `A migração ${m.version} já foi aplicada, mas o ficheiro foi alterado (checksum diferente).`,
        );
      }
    }

    const applied: string[] = [];
    for (const m of migracoes) {
      if (aplicadas.has(m.version)) continue;
      try {
        await client.query("begin");
        await client.query(m.sql);
        await client.query(
          "insert into sistema.schema_migration (version, checksum) values ($1, $2)",
          [m.version, m.checksum],
        );
        await client.query("commit");
      } catch (erro) {
        await client.query("rollback");
        // Log do serviço: só a versão e o código SQLSTATE (a mensagem do Postgres fica no erro, para o terminal).
        log.error("migration.failed", { migration: m.version, error_code: errorCode(erro) });
        throw new OperatorError(
          `Falha ao aplicar a migração ${m.version}: ${(erro as Error).message}`,
          {
            cause: erro,
          },
        );
      }
      applied.push(m.version);
      log.info("migration.applied", { migration: m.version });
    }
    log.info("migration.done", { count: applied.length });
    return { applied };
  } finally {
    await client.end();
  }
}

/**
 * Define o início de sessão e a palavra-passe do papel hh_app. Corre como dono.
 * A palavra-passe é formatada pelo Postgres (`format('%L')`) e nunca é registada.
 */
export async function setAppRolePassword(ownerUrl: string, password: string): Promise<void> {
  const client = new pg.Client({ connectionString: ownerUrl });
  await client.connect();
  try {
    const r = await client.query<{ stmt: string }>(
      "select format('alter role hh_app login password %L', $1::text) as stmt",
      [password],
    );
    const stmt = r.rows[0]?.stmt;
    if (!stmt)
      throw new OperatorError("Não foi possível preparar a definição da palavra-passe do hh_app.");
    await client.query(stmt);
  } finally {
    await client.end();
  }
}
