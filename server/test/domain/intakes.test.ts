import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DomainError } from "../../src/domain/errors.js";
import {
  closeDayIntakes,
  logIntake,
  recordPromptIssued,
  touchHeartbeat,
} from "../../src/domain/intakes.js";
import { addSupplement, stopSupplement } from "../../src/domain/supplements.js";
import { createMigratedDatabase, type TestDatabase } from "../helpers/db.js";
import { AGORA, ctx, openAppDb } from "../helpers/domain.js";

let tdb: TestDatabase;
let h: ReturnType<typeof openAppDb>;
let alfa: string;
let beta: string;

beforeAll(async () => {
  tdb = await createMigratedDatabase();
  h = openAppDb(tdb.appUrl);
  const base = { dose: "1 cápsula", started_on: "2026-12-01" };
  alfa = (await addSupplement(h.db, ctx, { ...base, name: "Alfa", block: "manha" })).id;
  beta = (await addSupplement(h.db, ctx, { ...base, name: "Beta", block: "manha" })).id;
  await addSupplement(h.db, ctx, { ...base, name: "Gama", block: "noite" });
});
afterAll(async () => {
  await h.pool.end();
  await tdb.drop();
});

const rest = { channel: "rest", now: AGORA } as const;

async function estado(dia: string): Promise<Record<string, string>> {
  const r = await h.db.query<{ name: string; status: string }>(
    `select s.name, i.status from factos.intake i join factos.supplement s on s.id = i.supplement_id
      where i.day = $1`,
    [dia],
  );
  return Object.fromEntries(r.rows.map((x) => [x.name, x.status]));
}

async function rejeita(p: Promise<unknown>, code: string) {
  const e = await p.then(
    () => null,
    (x: unknown) => x,
  );
  expect(e).toBeInstanceOf(DomainError);
  expect((e as DomainError).code).toBe(code);
}

describe("logIntake", () => {
  it("só com o bloco aplica-se a todos os suplementos do bloco nessa data", async () => {
    const r = await logIntake(h.db, ctx, { answer: "taken", block: "manha", date: "2026-12-02" });
    expect(r.recorded).toBe(2);
    expect(r.replayed).toBe(false);
    expect(r.date).toBe("2026-12-02");
    expect(r.items.map((i) => i.name)).toEqual(["Alfa", "Beta"]);
    expect(await estado("2026-12-02")).toEqual({ Alfa: "taken", Beta: "taken" });
    expect(r.summary_pt).toContain("Manhã");
  });

  it("por omissão a data é hoje em Lisboa", async () => {
    const r = await logIntake(h.db, ctx, { answer: "taken", block: "noite" });
    expect(r.date).toBe("2026-12-14");
    expect(await estado("2026-12-14")).toEqual({ Gama: "taken" });
  });

  it('"tomei todos menos o Beta": ids sem bloco, o bloco vem da versão válida', async () => {
    const dia = "2026-12-03";
    const r = await logIntake(h.db, ctx, { answer: "taken", supplement_ids: [alfa], date: dia });
    expect(r.recorded).toBe(1);
    expect(r.items[0]).toMatchObject({ name: "Alfa", block: "manha", status: "taken" });
    await logIntake(h.db, ctx, { answer: "not_taken", supplement_ids: [beta], date: dia });
    expect(await estado(dia)).toEqual({ Alfa: "taken", Beta: "not_taken" });
  });

  it("repetir o mesmo pedido não grava de novo e devolve replayed", async () => {
    const dia = "2026-12-04";
    const pedido = { answer: "taken", block: "manha", date: dia } as const;
    await logIntake(h.db, ctx, pedido);
    const antes = await h.db.query("select id, answered_at from factos.intake where day = $1", [
      dia,
    ]);
    const r = await logIntake(h.db, ctx, pedido);
    expect(r.recorded).toBe(0);
    expect(r.replayed).toBe(true);
    const depois = await h.db.query("select id, answered_at from factos.intake where day = $1", [
      dia,
    ]);
    expect(depois.rows).toEqual(antes.rows);
  });

  it("taken substitui not_taken; not_taken nunca substitui taken", async () => {
    const dia = "2026-12-05";
    await logIntake(h.db, ctx, { answer: "not_taken", block: "manha", date: dia });
    expect(await estado(dia)).toEqual({ Alfa: "not_taken", Beta: "not_taken" });
    const t = await logIntake(h.db, ctx, { answer: "taken", block: "manha", date: dia });
    expect(t.recorded).toBe(2);
    expect(await estado(dia)).toEqual({ Alfa: "taken", Beta: "taken" });
    const n = await logIntake(h.db, ctx, { answer: "not_taken", block: "manha", date: dia });
    expect(n.recorded).toBe(0);
    expect(n.replayed).toBe(true);
    expect(await estado(dia)).toEqual({ Alfa: "taken", Beta: "taken" });
  });

  it("substitui no_answer, tanto por taken como por not_taken", async () => {
    const dia = "2026-12-06";
    await closeDayIntakes(h.db, { channel: "job", now: AGORA }, dia);
    expect((await estado(dia))["Alfa"]).toBe("no_answer");
    await logIntake(h.db, ctx, { answer: "taken", supplement_ids: [alfa], date: dia });
    await logIntake(h.db, ctx, { answer: "not_taken", supplement_ids: [beta], date: dia });
    expect(await estado(dia)).toMatchObject({
      Alfa: "taken",
      Beta: "not_taken",
      Gama: "no_answer",
    });
  });

  it("exige bloco ou suplementos, recusa datas futuras e ids ou blocos errados", async () => {
    await rejeita(logIntake(h.db, ctx, { answer: "taken" }), "VALIDATION");
    await rejeita(logIntake(h.db, ctx, { answer: "taken", supplement_ids: [] }), "VALIDATION");
    await rejeita(logIntake(h.db, ctx, { answer: "sim", block: "manha" }), "VALIDATION");
    await rejeita(
      logIntake(h.db, ctx, { answer: "taken", block: "manha", date: "2026-12-15" }),
      "VALIDATION",
    );
    await rejeita(
      logIntake(h.db, ctx, {
        answer: "taken",
        supplement_ids: ["00000000-0000-4000-8000-000000000000"],
      }),
      "NOT_FOUND",
    );
    await rejeita(
      logIntake(h.db, ctx, { answer: "taken", supplement_ids: [alfa], block: "noite" }),
      "INVALID_STATE",
    );
    // data anterior ao início do suplemento: não há nada válido nesse dia
    await rejeita(
      logIntake(h.db, ctx, { answer: "taken", block: "manha", date: "2026-11-01" }),
      "NOT_FOUND",
    );
  });

  it("um suplemento parado deixa de entrar no bloco a partir de stopped_on", async () => {
    const delta = (
      await addSupplement(h.db, ctx, {
        name: "Delta",
        dose: "1",
        block: "jantar",
        started_on: "2026-12-01",
      })
    ).id;
    await stopSupplement(h.db, ctx, { id: delta, stopped_on: "2026-12-08" });
    const antes = await logIntake(h.db, ctx, {
      answer: "taken",
      block: "jantar",
      date: "2026-12-07",
    });
    expect(antes.items.map((i) => i.name)).toEqual(["Delta"]);
    await rejeita(
      logIntake(h.db, ctx, { answer: "taken", block: "jantar", date: "2026-12-08" }),
      "NOT_FOUND",
    );
  });

  it("audita só nomes de campos, no canal certo", async () => {
    await logIntake(h.db, rest, { answer: "taken", block: "manha", date: "2026-12-09" });
    const r = await h.db.query<{ channel: string; fields: string[]; entity_id: string | null }>(
      `select channel, fields, entity_id from sistema.audit_log
        where action = 'log_intake' and channel = 'rest' order by id desc limit 1`,
    );
    expect(r.rows[0]?.channel).toBe("rest");
    expect(r.rows[0]?.fields).toEqual(expect.arrayContaining(["status", "day", "block"]));
    expect(JSON.stringify(r.rows[0])).not.toContain("taken");
  });
});

describe("closeDayIntakes", () => {
  it("grava no_answer para o esperado sem linha, não toca nas existentes e é idempotente", async () => {
    const dia = "2026-12-10";
    await logIntake(h.db, ctx, { answer: "taken", supplement_ids: [alfa], date: dia });
    const n = await closeDayIntakes(h.db, { channel: "job", now: AGORA }, dia);
    expect(n).toBe(2);
    expect(await estado(dia)).toEqual({ Alfa: "taken", Beta: "no_answer", Gama: "no_answer" });
    expect(await closeDayIntakes(h.db, { channel: "job", now: AGORA }, dia)).toBe(0);
  });

  it("não inclui suplementos parados nesse dia nem ainda não iniciados", async () => {
    // Delta foi parado a 2026-12-08; em 2026-11-30 ainda nada tinha começado
    const r = await closeDayIntakes(h.db, { channel: "job", now: AGORA }, "2026-12-11");
    expect(r).toBe(3);
    expect(await estado("2026-12-11")).not.toHaveProperty("Delta");
    expect(await closeDayIntakes(h.db, { channel: "job", now: AGORA }, "2026-11-30")).toBe(0);
  });

  it("rejeita um dia inválido", async () => {
    await rejeita(closeDayIntakes(h.db, { channel: "job", now: AGORA }, "ontem"), "VALIDATION");
  });
});

describe("touchHeartbeat e recordPromptIssued", () => {
  it("touchHeartbeat cria e depois atualiza o último pedido dos atalhos", async () => {
    await touchHeartbeat(h.db, rest, new Date("2026-12-14T09:00:00Z"));
    await touchHeartbeat(h.db, rest, new Date("2026-12-14T10:00:00Z"));
    const r = await h.db.query<{ t: Date }>(
      "select last_seen_at as t from sistema.client_heartbeat where client = 'shortcuts'",
    );
    expect(r.rowCount).toBe(1);
    expect(r.rows[0]?.t.toISOString()).toBe("2026-12-14T10:00:00.000Z");
  });

  it("recordPromptIssued é idempotente para auto e reabre o aviso manual", async () => {
    const base = {
      day: "2026-12-14",
      block: "manha",
      supplement_ids: [alfa],
      issued_at: "2026-12-14T09:00:07.000Z",
      issued_hour: 9,
    };
    await recordPromptIssued(h.db, rest, [
      { ...base, prompt_id: "2026-12-14.manha.h09", source: "auto" },
      { ...base, prompt_id: "2026-12-14.manha.m09", source: "manual" },
    ]);
    await h.db.query(
      "update sistema.reminder_prompt set answer = 'not_taken', answered_at = now() where day = '2026-12-14'",
    );
    await recordPromptIssued(h.db, rest, [
      { ...base, prompt_id: "2026-12-14.manha.h09", source: "auto", supplement_ids: [alfa, beta] },
      {
        ...base,
        prompt_id: "2026-12-14.manha.m09",
        source: "manual",
        supplement_ids: [alfa, beta],
      },
    ]);
    const r = await h.db.query<{
      prompt_id: string;
      answer: string | null;
      n: number;
      source: string;
    }>(
      `select prompt_id, answer, source, cardinality(supplement_ids)::int as n
         from sistema.reminder_prompt where day = '2026-12-14' order by prompt_id`,
    );
    expect(r.rows).toEqual([
      { prompt_id: "2026-12-14.manha.h09", answer: "not_taken", source: "auto", n: 1 },
      { prompt_id: "2026-12-14.manha.m09", answer: null, source: "manual", n: 2 },
    ]);
  });
});
