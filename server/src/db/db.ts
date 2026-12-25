import type pg from "pg";

/** Superfície mínima de consulta, igual dentro e fora de uma transação. */
export interface Queryable {
  query<R extends pg.QueryResultRow = pg.QueryResultRow>(
    text: string,
    params?: unknown[],
  ): Promise<pg.QueryResult<R>>;
}

/** Abstração mínima sobre pg.Pool: `query` e `transaction(fn)`. */
export interface Db extends Queryable {
  transaction<T>(fn: (tx: Queryable) => Promise<T>): Promise<T>;
}

export function createDb(pool: pg.Pool): Db {
  return {
    query: (text, params) => pool.query(text, params),
    async transaction(fn) {
      const client = await pool.connect();
      let destruir: Error | undefined;
      try {
        await client.query("begin");
        const resultado = await fn({ query: (text, params) => client.query(text, params) });
        await client.query("commit");
        return resultado;
      } catch (e) {
        // Se o rollback falhar, a ligação está avariada: release(erro) destrói-a em vez de a devolver.
        await client.query("rollback").catch((r: unknown) => {
          destruir = r instanceof Error ? r : new Error("rollback falhou");
        });
        throw e;
      } finally {
        client.release(destruir);
      }
    },
  };
}
