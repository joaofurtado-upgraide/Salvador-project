import { describe, expect, it, vi } from "vitest";
import { loadConfig } from "../../src/config.js";
import { closePool, getPool } from "../../src/db/pool.js";

describe("getPool", () => {
  it("falha com mensagem clara, sem valores, se DATABASE_URL faltar", () => {
    expect(() => getPool(loadConfig({}))).toThrow(/DATABASE_URL/);
  });
});

describe("loadConfig (base de dados)", () => {
  it("as variáveis da base de dados são opcionais", () => {
    const c = loadConfig({ DATABASE_URL: "postgres://u:p@h/db" });
    expect(c.DATABASE_URL).toBe("postgres://u:p@h/db");
    expect(c.MIGRATION_DATABASE_URL).toBeUndefined();
    expect(c.APP_DB_PASSWORD).toBeUndefined();
  });
});

describe("getPool (erros de ligações inativas)", () => {
  it("tem um handler que regista só o código, para um erro numa ligação inativa não derrubar o processo", async () => {
    const escrita = vi.spyOn(process.stderr, "write").mockImplementation(() => true);
    const pool = getPool(loadConfig({ DATABASE_URL: "postgres://u:p@localhost:1/db" }));
    try {
      expect(pool.listenerCount("error")).toBeGreaterThan(0);
      expect(() =>
        pool.emit("error", Object.assign(new Error("segredo-na-mensagem"), { code: "57P01" })),
      ).not.toThrow();
      const linha = String(escrita.mock.calls[0]?.[0]);
      expect(linha).toContain("57P01");
      expect(linha).not.toContain("segredo-na-mensagem");
    } finally {
      escrita.mockRestore();
      await closePool();
    }
  });
});
