import type pg from "pg";
import { describe, expect, it } from "vitest";
import { createDb } from "../../src/db/db.js";

function poolFalso(falhaRollback: boolean) {
  const libertados: unknown[] = [];
  const cliente = {
    query: async (texto: string) => {
      if (texto === "rollback" && falhaRollback) throw new Error("ligação perdida");
      return { rows: [], rowCount: 0 };
    },
    release: (erro?: unknown) => libertados.push(erro),
  };
  const pool = { connect: async () => cliente } as unknown as pg.Pool;
  return { pool, libertados };
}

describe("createDb.transaction", () => {
  it("devolve a ligação normalmente se o rollback correr bem", async () => {
    const { pool, libertados } = poolFalso(false);
    await expect(
      createDb(pool).transaction(async () => {
        throw new Error("falha de negócio");
      }),
    ).rejects.toThrow("falha de negócio");
    expect(libertados).toEqual([undefined]);
  });

  it("destrói a ligação (release com erro) se o rollback falhar, e propaga o erro original", async () => {
    const { pool, libertados } = poolFalso(true);
    await expect(
      createDb(pool).transaction(async () => {
        throw new Error("falha de negócio");
      }),
    ).rejects.toThrow("falha de negócio");
    expect(libertados).toHaveLength(1);
    expect(libertados[0]).toBeInstanceOf(Error);
  });
});
