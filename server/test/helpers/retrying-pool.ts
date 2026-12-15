import pg from "pg";
import { poolTypes } from "../../src/db/pool.js";

const TENTATIVAS = 5;

/** Só erros de estabelecimento da ligação (antes de qualquer query): seguros de repetir. */
export function isConnectionEstablishmentError(e: unknown): boolean {
  const err = e as NodeJS.ErrnoException | undefined;
  if (!err) return false;
  if (err.code === "ECONNRESET" || err.code === "ECONNREFUSED") return true;
  return /Connection terminated unexpectedly/i.test(err.message ?? "");
}

function espera(tentativa: number): Promise<void> {
  const ms = 100 * 2 ** (tentativa - 1) + Math.floor(Math.random() * 100);
  return new Promise((r) => setTimeout(r, ms));
}

/**
 * Só para testes: o port-forward do Docker Desktop repõe ligações em rajadas (ECONNRESET). Repete
 * `connect()` (nas duas formas, promessa e callback; o `pool.query` usa a de callback) até 5 vezes,
 * com recuo e jitter, e só para erros ao estabelecer a ligação. Erros de queries nunca se repetem.
 */
export class RetryingPool extends pg.Pool {
  constructor(config: pg.PoolConfig) {
    super({ keepAlive: true, types: poolTypes, ...config });
    this.on("error", () => undefined);
  }

  private async ligar(): Promise<pg.PoolClient> {
    for (let i = 1; ; i++) {
      try {
        return await new Promise<pg.PoolClient>((resolve, reject) => {
          super.connect((err: Error | undefined, client?: pg.PoolClient) =>
            err || !client ? reject(err ?? new Error("sem cliente")) : resolve(client),
          );
        });
      } catch (e) {
        if (i >= TENTATIVAS || !isConnectionEstablishmentError(e)) throw e;
        await espera(i);
      }
    }
  }

  override connect(): Promise<pg.PoolClient>;
  override connect(
    callback: (
      err: Error | undefined,
      client: pg.PoolClient | undefined,
      done: (release?: unknown) => void,
    ) => void,
  ): void;
  override connect(
    callback?: (
      err: Error | undefined,
      client: pg.PoolClient | undefined,
      done: (release?: unknown) => void,
    ) => void,
  ): Promise<pg.PoolClient> | void {
    if (!callback) return this.ligar();
    this.ligar().then(
      (client) => callback(undefined, client, (r?: unknown) => client.release(r as boolean)),
      (err: Error) => callback(err, undefined, () => undefined),
    );
  }
}
