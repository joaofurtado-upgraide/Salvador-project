import { describe, expect, it } from "vitest";
import { isConnectionEstablishmentError, RetryingPool } from "../helpers/retrying-pool.js";

describe("RetryingPool (só testes)", () => {
  it("só repete erros de estabelecimento da ligação", () => {
    expect(
      isConnectionEstablishmentError(Object.assign(new Error("x"), { code: "ECONNRESET" })),
    ).toBe(true);
    expect(
      isConnectionEstablishmentError(Object.assign(new Error("x"), { code: "ECONNREFUSED" })),
    ).toBe(true);
    expect(isConnectionEstablishmentError(new Error("Connection terminated unexpectedly"))).toBe(
      true,
    );
    expect(isConnectionEstablishmentError(Object.assign(new Error("x"), { code: "23505" }))).toBe(
      false,
    );
    expect(isConnectionEstablishmentError(new Error("syntax error"))).toBe(false);
  });

  it("repete connect (promessa e callback) e acaba por falhar com o erro original", async () => {
    // Porta 1: ECONNREFUSED sempre; confirma as duas formas e o limite de 5 tentativas.
    const pool = new RetryingPool({ connectionString: "postgres://u:p@127.0.0.1:1/db" });
    let tentativas = 0;
    const original = Object.getPrototypeOf(RetryingPool.prototype).connect as (
      this: unknown,
      cb: (e?: Error) => void,
    ) => void;
    Object.getPrototypeOf(RetryingPool.prototype).connect = function (cb: (e?: Error) => void) {
      tentativas++;
      cb(Object.assign(new Error("refused"), { code: "ECONNREFUSED" }));
    };
    try {
      await expect(pool.connect()).rejects.toThrow("refused");
      expect(tentativas).toBe(5);
      tentativas = 0;
      const erro = await new Promise<Error | undefined>((resolve) =>
        pool.connect((e) => resolve(e)),
      );
      expect(erro?.message).toBe("refused");
      expect(tentativas).toBe(5);
    } finally {
      Object.getPrototypeOf(RetryingPool.prototype).connect = original;
      await pool.end();
    }
  }, 30_000);
});
