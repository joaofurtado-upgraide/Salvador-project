import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { lisbonDay } from "../src/domain/time.js";
import { dueJobs, runJobs } from "../src/jobs.js";
import { createMigratedDatabase, type TestDatabase } from "./helpers/db.js";
import { openAppDb } from "./helpers/domain.js";

describe("dueJobs", () => {
  it("inverno: Lisboa = UTC", () => {
    expect(dueJobs(new Date("2026-01-15T06:30:00Z"))).toEqual(["morning_window"]);
    expect(dueJobs(new Date("2026-01-15T03:45:00Z"))).toEqual(["backup"]);
    expect(dueJobs(new Date("2026-01-15T05:00:00Z"))).toEqual(["close_day"]);
    expect(dueJobs(new Date("2026-01-15T13:00:00Z"))).toEqual(["midday_sync"]);
    expect(dueJobs(new Date("2026-01-15T11:00:00Z"))).toEqual(["morning_window"]);
  });

  it("verão: Lisboa = UTC+1", () => {
    expect(dueJobs(new Date("2026-07-15T05:30:00Z"))).toEqual(["morning_window"]);
    expect(dueJobs(new Date("2026-07-15T02:45:00Z"))).toEqual(["backup"]);
    expect(dueJobs(new Date("2026-07-15T04:00:00Z"))).toEqual(["close_day"]);
    expect(dueJobs(new Date("2026-07-15T12:00:00Z"))).toEqual(["midday_sync"]);
    // 06:30 UTC no verão são 07:30 em Lisboa: continua na janela da manhã
    expect(dueJobs(new Date("2026-07-15T06:30:00Z"))).toEqual(["morning_window"]);
  });

  it("a janela de 15 minutos que contém a hora decide (tolerância ao atraso do cron)", () => {
    expect(dueJobs(new Date("2026-01-15T06:44:59Z"))).toEqual(["morning_window"]);
    expect(dueJobs(new Date("2026-01-15T03:52:00Z"))).toEqual(["backup"]);
    expect(dueJobs(new Date("2026-01-15T13:14:00Z"))).toEqual(["midday_sync"]);
  });

  it("fora das horas das tarefas não há nada", () => {
    expect(dueJobs(new Date("2026-01-15T06:14:00Z"))).toEqual([]);
    expect(dueJobs(new Date("2026-01-15T11:15:00Z"))).toEqual([]);
    expect(dueJobs(new Date("2026-01-15T12:00:00Z"))).toEqual([]);
    expect(dueJobs(new Date("2026-01-15T00:00:00Z"))).toEqual([]);
  });

  it("dia da mudança de hora (2026-03-29): 01:00 UTC passa a ser 02:00 em Lisboa", () => {
    // Antes da mudança (00:59 UTC = 00:59 em Lisboa) e depois (01:00 UTC = 02:00 em Lisboa).
    expect(dueJobs(new Date("2026-03-29T00:59:00Z"))).toEqual([]);
    // 03:45 em Lisboa já é verão: 02:45 UTC
    expect(dueJobs(new Date("2026-03-29T02:45:00Z"))).toEqual(["backup"]);
    expect(dueJobs(new Date("2026-03-29T03:45:00Z"))).toEqual([]);
    expect(dueJobs(new Date("2026-03-29T05:30:00Z"))).toEqual(["morning_window"]);
    expect(dueJobs(new Date("2026-03-29T12:00:00Z"))).toEqual(["midday_sync"]);
    // Na véspera ainda é inverno
    expect(dueJobs(new Date("2026-03-28T06:30:00Z"))).toEqual(["morning_window"]);
  });

  it("dia da mudança de hora de outono (2026-10-25)", () => {
    expect(dueJobs(new Date("2026-10-25T02:45:00Z"))).toEqual([]);
    expect(dueJobs(new Date("2026-10-25T03:45:00Z"))).toEqual(["backup"]);
  });

  it("lisbonDay devolve a data local", () => {
    expect(lisbonDay(new Date("2026-07-15T23:30:00Z"))).toBe("2026-07-16");
    expect(lisbonDay(new Date("2026-01-15T23:30:00Z"))).toBe("2026-01-15");
  });
});

describe("runJobs", () => {
  let tdb: TestDatabase;
  let h: ReturnType<typeof openAppDb>;
  beforeAll(async () => {
    tdb = await createMigratedDatabase();
    h = openAppDb(tdb.appUrl);
  });
  afterAll(async () => {
    await h.pool.end();
    await tdb.drop();
  });

  async function linhas(
    job: string,
  ): Promise<
    { status: string; error_code: string | null; day: string; duration_ms: number | null }[]
  > {
    const r = await h.db.query<{
      status: string;
      error_code: string | null;
      day: string;
      duration_ms: number | null;
    }>(
      `select status, error_code, to_char(day, 'YYYY-MM-DD') as day, duration_ms
         from sistema.job_run where job = $1 order by created_at`,
      [job],
    );
    return r.rows;
  }

  it("sem tarefas devidas não grava nada", async () => {
    const r = await runJobs(h.db, new Date("2026-01-15T00:00:00Z"));
    expect(r).toEqual([]);
    const n = await h.db.query("select 1 from sistema.job_run");
    expect(n.rowCount).toBe(0);
  });

  it("regista a tarefa devida como skipped/not_implemented, com o dia de Lisboa", async () => {
    const r = await runJobs(h.db, new Date("2026-07-15T05:30:00Z"));
    expect(r).toEqual([{ job: "morning_window", result: "skipped" }]);
    const l = await linhas("morning_window");
    expect(l).toHaveLength(1);
    expect(l[0]).toMatchObject({
      status: "skipped",
      error_code: "not_implemented",
      day: "2026-07-15",
    });
    expect(l[0]?.duration_ms).toBeGreaterThanOrEqual(0);
  });

  it("idempotente por (tarefa, dia): se já há ok, não repete", async () => {
    await h.db.query(
      "insert into sistema.job_run (job, day, status, finished_at, duration_ms) values ('midday_sync', '2026-01-20', 'ok', now(), 5)",
    );
    const r = await runJobs(h.db, new Date("2026-01-20T13:00:00Z"));
    expect(r).toEqual([{ job: "midday_sync", result: "already_done" }]);
    expect(await linhas("midday_sync")).toHaveLength(1);
  });

  it("um ok de outro dia não impede a execução de hoje", async () => {
    const r = await runJobs(h.db, new Date("2026-01-21T13:00:00Z"));
    expect(r).toEqual([{ job: "midday_sync", result: "skipped" }]);
    expect(await linhas("midday_sync")).toHaveLength(2);
  });

  it("close_day corre a sério: grava no_answer do dia anterior e regista ok", async () => {
    const sup = await h.db.query<{ id: string }>(
      `insert into factos.supplement (name, started_on, origin) values ('Teste fecho', '2026-01-01', 'seed') returning id`,
    );
    const id = (sup.rows[0] as { id: string }).id;
    await h.db.query(
      `insert into factos.supplement_version (supplement_id, valid_from, dose, block)
       values ($1, '2026-01-01', '1', 'manha')`,
      [id],
    );
    const r = await runJobs(h.db, new Date("2026-01-15T05:00:00Z"));
    expect(r).toEqual([{ job: "close_day", result: "ok" }]);
    const l = await linhas("close_day");
    expect(l[0]).toMatchObject({ status: "ok", error_code: null, day: "2026-01-15" });
    const i = await h.db.query<{ status: string; day: string }>(
      "select status, to_char(day, 'YYYY-MM-DD') as day from factos.intake where supplement_id = $1",
      [id],
    );
    expect(i.rows).toEqual([{ status: "no_answer", day: "2026-01-14" }]);
    // idempotente: com um ok no dia, não repete
    expect(await runJobs(h.db, new Date("2026-01-15T05:10:00Z"))).toEqual([
      { job: "close_day", result: "already_done" },
    ]);
    expect(await linhas("close_day")).toHaveLength(1);
  });

  it("grava auditoria com o canal job", async () => {
    const r = await h.db.query("select 1 from sistema.audit_log where channel = 'job'");
    expect(r.rowCount).toBeGreaterThan(0);
  });
});
