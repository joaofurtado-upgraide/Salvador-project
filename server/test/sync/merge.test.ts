import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { juntarEGravar } from "../../src/sync/merge.js";
import { AGORA, criarAmbiente, type Ambiente } from "./helpers.js";

let a: Ambiente;
beforeEach(async () => {
  a = await criarAmbiente({ ligar: false });
});
afterEach(async () => {
  await a.fechar();
});

describe("juntarEGravar: auditoria de erro", () => {
  const ctx = { channel: "job", now: AGORA } as const;
  const auditoria = async () =>
    (
      await a.db.query<{ result: string; fields: string[] }>(
        "select result, fields from sistema.audit_log where action = 'upsert_daily_metrics'",
      )
    ).rows;

  it("erro de base de dados: a linha 'error' fica gravada (fora da transação abortada) e nada se grava", async () => {
    // O ano 0 não existe no Postgres: a transação aborta.
    const dias = [{ day: "0000-01-01", values: { whoop_recovery: 50 }, rawIds: {} }];
    await expect(juntarEGravar(a.db, ctx, "whoop", dias)).rejects.toBeDefined();
    expect(await auditoria()).toEqual([{ result: "error", fields: [] }]);
    expect((await a.db.query("select 1 from factos.daily_metric")).rowCount).toBe(0);
  });

  it("dados inválidos (DomainError): a linha 'rejected' também fica gravada, uma só vez", async () => {
    // Um id de arquivo fora dos inteiros seguros falha a validação do upsert.
    const dias = [
      { day: "2026-12-14", values: { whoop_recovery: 50 }, rawIds: { whoop_recovery: [1e30] } },
    ];
    await expect(juntarEGravar(a.db, ctx, "whoop", dias)).rejects.toBeDefined();
    expect(await auditoria()).toEqual([{ result: "rejected", fields: [] }]);
  });
});
