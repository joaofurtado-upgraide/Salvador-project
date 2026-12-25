import { describe, expect, it, vi } from "vitest";
import type { Db } from "../../src/db/db.js";
import { z } from "zod";
import { DomainError } from "../../src/domain/errors.js";
import { parseOrDomainError } from "../../src/mcp/validate.js";

const schema = z.strictObject({ a: z.number().min(5), b: z.string().optional() });

describe("parseOrDomainError", () => {
  it("devolve o valor validado", () => {
    expect(parseOrDomainError(schema, { a: 6 })).toEqual({ a: 6 });
  });

  it("lança VALIDATION em português, com os campos e sem os valores", () => {
    try {
      parseOrDomainError(schema, { a: 1234, b: 7 });
      expect.unreachable();
    } catch (e) {
      expect(e).toBeInstanceOf(DomainError);
      const d = e as DomainError;
      expect(d.code).toBe("VALIDATION");
      expect(d.message).toMatch(/^Dados inválidos/);
      expect(d.message).toContain("a");
      expect(d.message).toContain("b");
      expect(d.message).not.toContain("1234");
    }
  });

  it("campos desconhecidos também são recusados", () => {
    expect(() => parseOrDomainError(schema, { a: 6, x: 1 })).toThrow(/Dados inválidos/);
  });
});

describe("mensagens em português", () => {
  it("o motivo está em português e não repete o valor", () => {
    try {
      parseOrDomainError(z.strictObject({ n: z.number() }), { n: "valor-secreto-123" });
      expect.unreachable();
    } catch (e) {
      const m = (e as DomainError).message;
      expect(m).toMatch(/n: Entrada inválida/);
      expect(m).not.toMatch(/expected|received|Invalid input/);
      expect(m).not.toContain("valor-secreto-123");
    }
  });

  it("mensagens próprias prevalecem", () => {
    expect(() => parseOrDomainError(z.number().min(5, { error: "demasiado baixo" }), 1)).toThrow(
      /demasiado baixo/,
    );
  });

  it("um caso de uso de escrita também valida em português", async () => {
    const { recordMeasurement } = await import("../../src/domain/measurements.js");
    // Db falso: a validação falha antes de qualquer transação; só a linha de auditoria 'rejected'
    // chega ao `query`, por isso nada é registado em stderr.
    const query = vi.fn().mockResolvedValue({ rows: [], rowCount: 0 });
    const transaction = vi.fn();
    const db = { query, transaction } as unknown as Db;
    const entrada = { type: "weight", values: { kg: "valor-secreto-123" } };
    const erro = await recordMeasurement(db, { channel: "mcp" }, entrada).then(
      () => null,
      (x: unknown) => x,
    );
    expect(erro).toBeInstanceOf(DomainError);
    const m = (erro as DomainError).message;
    expect(m).toMatch(/^Dados inválidos\. .*(esperad|inválid)/);
    expect(m).not.toMatch(/expected|received/);
    expect(m).not.toContain("valor-secreto-123");
    expect(transaction).not.toHaveBeenCalled();
    expect(JSON.stringify(query.mock.calls)).not.toContain("valor-secreto-123");
  });
});
