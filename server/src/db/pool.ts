import pg from "pg";
import { log } from "../log.js";
import { loadConfig, type Config } from "../config.js";

let pool: pg.Pool | undefined;

/**
 * O pg devolve `numeric` (OID 1700) como texto. Os valores de saúde aqui cabem folgadamente num
 * double, por isso convertem-se para número em todos os pools que criamos (e só nesses). O `int8`
 * (contagens) fica como está: os `::text` já tratados nas queries não mudam.
 */
export const poolTypes = {
  getTypeParser: ((oid: number, format?: "text" | "binary") =>
    oid === 1700
      ? (v: string | null) => (v === null ? null : Number(v))
      : pg.types.getTypeParser(oid, format as "text")) as typeof pg.types.getTypeParser,
};

/** Cria um pool com o parser de `numeric`. Usado pela aplicação e pelos testes. */
export function createPool(connectionString: string, max?: number): pg.Pool {
  return new pg.Pool({ connectionString, types: poolTypes, ...(max ? { max } : {}) });
}

/** Devolve o pool da aplicação (papel hh_app). Falha com mensagem clara se faltar DATABASE_URL. */
export function getPool(config: Config = loadConfig()): pg.Pool {
  if (pool) return pool;
  if (!config.DATABASE_URL) {
    throw new Error(
      "Falta a variável de ambiente DATABASE_URL (ligação da aplicação à base de dados).",
    );
  }
  pool = createPool(config.DATABASE_URL);
  // Sem este handler, um erro numa ligação inativa derrubava o processo.
  pool.on("error", (erro: Error & { code?: string }) => {
    log.error("db.pool_error", { error_code: erro.code ?? "desconhecido" });
  });
  return pool;
}

/** Fecha o pool, se existir. */
export async function closePool(): Promise<void> {
  const atual = pool;
  pool = undefined;
  if (atual) await atual.end();
}
