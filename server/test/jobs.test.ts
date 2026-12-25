import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { lisbonDay } from "../src/domain/time.js";
import { dueJobs, runJobs } from "../src/jobs.js";
import { createMigratedDatabase, type TestDatabase } from "./helpers/db.js";
import { openAppDb } from "./helpers/domain.js";
import { MemoryBackupStore } from "../src/ops/backup-store.js";
import type { PgTools } from "../src/ops/pg-tools.js";
import { Readable } from "node:stream";
import { randomBytes } from "node:crypto";

describe("dueJobs", () => {
  it("inverno: Lisboa = UTC", () => {
    expect(dueJobs(new Date("2026-01-15T06:30:00Z"))).toEqual(["daily_insight"]);
    expect(dueJobs(new Date("2026-01-15T03:30:00Z"))).toEqual(["backup"]);
    expect(dueJobs(new Date("2026-01-15T05:00:00Z"))).toEqual(["close_day"]);
    expect(dueJobs(new Date("2026-01-15T13:00:00Z"))).toEqual([]);
    expect(dueJobs(new Date("2026-01-15T11:00:00Z"))).toEqual(["daily_insight"]);
  });

  it("verão: Lisboa = UTC+1", () => {
    expect(dueJobs(new Date("2026-07-15T05:30:00Z"))).toEqual(["daily_insight"]);
    expect(dueJobs(new Date("2026-07-15T02:30:00Z"))).toEqual(["backup"]);
    expect(dueJobs(new Date("2026-07-15T04:00:00Z"))).toEqual(["close_day"]);
    expect(dueJobs(new Date("2026-07-15T12:00:00Z"))).toEqual([]);
    // 06:30 UTC no verão são 07:30 em Lisboa: continua na janela da manhã
    expect(dueJobs(new Date("2026-07-15T06:30:00Z"))).toEqual(["daily_insight"]);
  });

  it("a janela de 15 minutos que contém a hora decide (tolerância ao atraso do cron)", () => {
    expect(dueJobs(new Date("2026-01-15T06:44:59Z"))).toEqual(["daily_insight"]);
    expect(dueJobs(new Date("2026-01-15T03:37:00Z"))).toEqual(["backup"]);
    expect(dueJobs(new Date("2026-01-15T13:14:00Z"))).toEqual([]);
  });

  it("fora das horas das tarefas não há nada", () => {
    expect(dueJobs(new Date("2026-01-15T03:14:00Z"))).toEqual([]);
    expect(dueJobs(new Date("2026-01-15T11:15:00Z"))).toEqual([]);
    expect(dueJobs(new Date("2026-01-15T12:00:00Z"))).toEqual([]);
    expect(dueJobs(new Date("2026-01-15T00:00:00Z"))).toEqual([]);
  });

  it("dia da mudança de hora (2026-03-29): 01:00 UTC passa a ser 02:00 em Lisboa", () => {
    // Antes da mudança (00:59 UTC = 00:59 em Lisboa) e depois (01:00 UTC = 02:00 em Lisboa).
    expect(dueJobs(new Date("2026-03-29T00:59:00Z"))).toEqual([]);
    // 03:30 em Lisboa já é verão: 02:30 UTC
    expect(dueJobs(new Date("2026-03-29T02:30:00Z"))).toEqual(["backup"]);
    // 04:30 em Lisboa: ainda na janela de recuperação do backup
    expect(dueJobs(new Date("2026-03-29T03:30:00Z"))).toEqual(["backup"]);
    expect(dueJobs(new Date("2026-03-29T05:30:00Z"))).toEqual(["daily_insight"]);
    expect(dueJobs(new Date("2026-03-29T12:00:00Z"))).toEqual([]);
    // Na véspera ainda é inverno
    expect(dueJobs(new Date("2026-03-28T06:30:00Z"))).toEqual(["daily_insight"]);
  });

  it("dia da mudança de hora de outono (2026-10-25)", () => {
    expect(dueJobs(new Date("2026-10-25T02:30:00Z"))).toEqual([]);
    expect(dueJobs(new Date("2026-10-25T03:30:00Z"))).toEqual(["backup"]);
  });

  // Correção C5 (docs/specs/revisao-codigo-correcoes.md). Nível: unitário.
  it("backup e fecho do dia têm janela de recuperação até à tarefa seguinte", () => {
    const casos: [string, string[]][] = [
      ["2026-01-15T03:15:00Z", []],
      ["2026-01-15T04:45:00Z", ["backup"]],
      ["2026-01-15T05:15:00Z", ["close_day"]],
      ["2026-01-15T06:15:00Z", ["close_day"]],
      ["2026-01-15T06:30:00Z", ["daily_insight"]],
      // verão: 05:45 UTC = 06:45 em Lisboa
      ["2026-07-15T05:15:00Z", ["close_day"]],
      ["2026-07-15T05:30:00Z", ["daily_insight"]],
    ];
    for (const [quando, esperado] of casos)
      expect(dueJobs(new Date(quando)), quando).toEqual(esperado);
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

  it("sem configuração de backup regista skipped/not_configured, com o dia de Lisboa", async () => {
    const r = await runJobs(h.db, new Date("2026-07-15T02:30:00Z"));
    expect(r).toEqual([{ job: "backup", result: "skipped" }]);
    const l = await linhas("backup");
    expect(l).toHaveLength(1);
    expect(l[0]).toMatchObject({
      status: "skipped",
      error_code: "not_configured",
      day: "2026-07-15",
    });
    expect(l[0]?.duration_ms).toBeGreaterThanOrEqual(0);
  });

  it("idempotente por (tarefa, dia): se já há ok, não repete", async () => {
    await h.db.query(
      "insert into sistema.job_run (job, day, status, finished_at, duration_ms) values ('backup', '2026-01-20', 'ok', now(), 5)",
    );
    const r = await runJobs(h.db, new Date("2026-01-20T03:30:00Z"));
    expect(r).toEqual([{ job: "backup", result: "already_done" }]);
    expect(await linhas("backup")).toHaveLength(2);
  });

  it("um ok de outro dia não impede a execução de hoje", async () => {
    const r = await runJobs(h.db, new Date("2026-01-21T03:30:00Z"));
    expect(r).toEqual([{ job: "backup", result: "skipped" }]);
    expect(await linhas("backup")).toHaveLength(3);
  });

  it("sem configuração, a linha skipped/not_configured é uma só por dia", async () => {
    await runJobs(h.db, new Date("2026-02-03T03:30:00Z"));
    await runJobs(h.db, new Date("2026-02-03T03:40:00Z"));
    const l = (await linhas("backup")).filter((x) => x.day === "2026-02-03");
    expect(l).toHaveLength(1);
    expect(l[0]).toMatchObject({ status: "skipped", error_code: "not_configured" });
  });

  const pgFalso = (falha: boolean): PgTools => ({
    dumpMajor: async () => 99,
    restoreMajor: async () => 99,
    dump: () => {
      const done = falha
        ? Promise.reject(Object.assign(new Error("x"), { code: "pg_dump_failed" }))
        : Promise.resolve();
      done.catch(() => undefined);
      return { stream: Readable.from([Buffer.from("dump ficticio")]), done };
    },
    restore: async () => undefined,
  });

  it("com configuração, o backup corre e regista ok; depois já está feito", async () => {
    const store = new MemoryBackupStore();
    const backup = { databaseUrl: tdb.ownerUrl, key: randomBytes(32), store, pg: pgFalso(false) };
    const r = await runJobs(h.db, new Date("2026-02-04T03:30:00Z"), { reader: null, backup });
    expect(r).toContainEqual({ job: "backup", result: "ok" });
    expect(await store.list("backups/")).toEqual(["backups/2026/02/04.dump.enc"]);
    const l = (await linhas("backup")).filter((x) => x.day === "2026-02-04");
    expect(l).toHaveLength(1);
    expect(l[0]).toMatchObject({ status: "ok" });
    const de_novo = await runJobs(h.db, new Date("2026-02-04T03:40:00Z"), { reader: null, backup });
    expect(de_novo).toContainEqual({ job: "backup", result: "already_done" });
  });

  it("backup que falha regista error com o código estável e o job falha", async () => {
    const store = new MemoryBackupStore();
    const backup = { databaseUrl: tdb.ownerUrl, key: randomBytes(32), store, pg: pgFalso(true) };
    await expect(
      runJobs(h.db, new Date("2026-02-05T03:30:00Z"), { reader: null, backup }),
    ).rejects.toMatchObject({ code: "pg_dump_failed" });
    const l = (await linhas("backup")).filter((x) => x.day === "2026-02-05");
    expect(l).toHaveLength(1);
    expect(l[0]).toMatchObject({ status: "error", error_code: "pg_dump_failed" });
    expect(store.objects.size).toBe(0);
  });

  describe("batimento do jobs", () => {
    const batimento = async () =>
      (
        await h.db.query<{ t: Date }>(
          "select last_seen_at as t from sistema.client_heartbeat where client = 'jobs'",
        )
      ).rows[0]?.t;

    it("grava o batimento em cada execução, mesmo sem nada para fazer", async () => {
      const t1 = new Date("2026-03-10T00:00:00Z");
      expect(await runJobs(h.db, t1)).toEqual([]);
      expect((await batimento())?.toISOString()).toBe(t1.toISOString());
      const t2 = new Date("2026-03-10T00:15:00Z");
      await runJobs(h.db, t2);
      expect((await batimento())?.toISOString()).toBe(t2.toISOString());
      const n = await h.db.query("select 1 from sistema.client_heartbeat where client = 'jobs'");
      expect(n.rowCount).toBe(1);
    });

    it("não enche o audit_log: sem linha 'ok' por batimento", async () => {
      await runJobs(h.db, new Date("2026-03-10T01:00:00Z"));
      await runJobs(h.db, new Date("2026-03-10T01:15:00Z"));
      const r = await h.db.query(
        "select 1 from sistema.audit_log where action = 'touch_jobs_heartbeat'",
      );
      expect(r.rowCount).toBe(0);
    });

    it("não mexe no batimento dos Atalhos", async () => {
      await h.db.query(
        `insert into sistema.client_heartbeat (client, last_seen_at) values ('shortcuts', '2026-03-09T10:00:00Z')
         on conflict (client) do update set last_seen_at = excluded.last_seen_at`,
      );
      await runJobs(h.db, new Date("2026-03-10T00:30:00Z"));
      const r = await h.db.query<{ t: Date }>(
        "select last_seen_at as t from sistema.client_heartbeat where client = 'shortcuts'",
      );
      expect(r.rows[0]?.t.toISOString()).toBe("2026-03-09T10:00:00.000Z");
    });

    it("grava o batimento mesmo que um job falhe", async () => {
      const store = new MemoryBackupStore();
      const backup = { databaseUrl: tdb.ownerUrl, key: randomBytes(32), store, pg: pgFalso(true) };
      const t = new Date("2026-03-11T03:30:00Z");
      await expect(runJobs(h.db, t, { reader: null, backup })).rejects.toBeDefined();
      expect((await batimento())?.toISOString()).toBe(t.toISOString());
    });
  });

  describe("ping do backup (dead man's switch)", () => {
    const URL_PING = "https://hc-ping.example/segredo";
    const mk = (fetchFalso: typeof fetch, pg: PgTools, url: string | null = URL_PING) => ({
      databaseUrl: tdb.ownerUrl,
      key: randomBytes(32),
      store: new MemoryBackupStore(),
      pg,
      ...(url ? { heartbeatUrl: url } : {}),
      fetch: fetchFalso,
    });

    it("backup bem-sucedido chama o URL uma vez, sem corpo nem parâmetros", async () => {
      const f = vi.fn(async () => new Response(null, { status: 200 }));
      await runJobs(h.db, new Date("2026-03-12T03:30:00Z"), {
        reader: null,
        backup: mk(f as unknown as typeof fetch, pgFalso(false)),
      });
      expect(f).toHaveBeenCalledTimes(1);
      const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
      expect(url).toBe(URL_PING);
      expect(init.body).toBeUndefined();
    });

    it("backup que falha não chama o URL", async () => {
      const f = vi.fn(async () => new Response(null, { status: 200 }));
      await expect(
        runJobs(h.db, new Date("2026-03-13T03:30:00Z"), {
          reader: null,
          backup: mk(f as unknown as typeof fetch, pgFalso(true)),
        }),
      ).rejects.toBeDefined();
      expect(f).not.toHaveBeenCalled();
    });

    it("falha do ping não faz falhar o backup", async () => {
      const f = vi.fn(async () => {
        throw new Error("sem rede");
      });
      const r = await runJobs(h.db, new Date("2026-03-14T03:30:00Z"), {
        reader: null,
        backup: mk(f as unknown as typeof fetch, pgFalso(false)),
      });
      expect(r).toContainEqual({ job: "backup", result: "ok" });
      const l = (await linhas("backup")).filter((x) => x.day === "2026-03-14");
      expect(l[0]).toMatchObject({ status: "ok" });
    });

    it("sem URL configurado não chama nada", async () => {
      const f = vi.fn(async () => new Response(null, { status: 200 }));
      await runJobs(h.db, new Date("2026-03-15T03:30:00Z"), {
        reader: null,
        backup: mk(f as unknown as typeof fetch, pgFalso(false), null),
      });
      expect(f).not.toHaveBeenCalled();
    });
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

  // Correção C5 (docs/specs/revisao-codigo-correcoes.md). Nível: integração.
  it("backup que falha às 03:30 volta a tentar na janela seguinte e regista ok", async () => {
    const store = new MemoryBackupStore();
    const mk = (falha: boolean) => ({
      reader: null,
      backup: { databaseUrl: tdb.ownerUrl, key: randomBytes(32), store, pg: pgFalso(falha) },
    });
    await expect(runJobs(h.db, new Date("2026-04-01T02:30:00Z"), mk(true))).rejects.toThrow();
    const r = await runJobs(h.db, new Date("2026-04-01T02:45:00Z"), mk(false));
    expect(r).toContainEqual({ job: "backup", result: "ok" });
    const l = (await linhas("backup")).filter((x) => x.day === "2026-04-01");
    expect(l.map((x) => x.status)).toEqual(["error", "ok"]);
  });

  it("com 3 erros no dia o backup deixa de tentar (teto de custo)", async () => {
    const store = new MemoryBackupStore();
    const deps = {
      reader: null,
      backup: { databaseUrl: tdb.ownerUrl, key: randomBytes(32), store, pg: pgFalso(true) },
    };
    for (const t of ["02:30", "02:45", "03:00"]) {
      await expect(runJobs(h.db, new Date(`2026-04-02T${t}:00Z`), deps)).rejects.toThrow();
    }
    const r = await runJobs(h.db, new Date("2026-04-02T03:15:00Z"), deps);
    expect(r).toContainEqual({ job: "backup", result: "skipped" });
    const l = (await linhas("backup")).filter((x) => x.day === "2026-04-02");
    expect(l.map((x) => x.status)).toEqual(["error", "error", "error"]);
  });

  it("close_day fecha os dias que ficaram por fechar desde o último ok, no máximo 7", async () => {
    const sup = await h.db.query<{ id: string }>(
      `insert into factos.supplement (name, started_on, origin) values ('Teste atraso', '2026-03-20', 'seed') returning id`,
    );
    const id = (sup.rows[0] as { id: string }).id;
    await h.db.query(
      `insert into factos.supplement_version (supplement_id, valid_from, dose, block)
       values ($1, '2026-03-20', '1', 'manha')`,
      [id],
    );
    // Um ok antigo, para o teste não depender dos outros deste ficheiro.
    await h.db.query(
      "insert into sistema.job_run (job, day, status, finished_at, duration_ms) values ('close_day', '2026-03-01', 'ok', now(), 1)",
    );
    const dias = async () =>
      (
        await h.db.query<{ day: string }>(
          "select to_char(day, 'YYYY-MM-DD') as day from factos.intake where supplement_id = $1 order by day",
          [id],
        )
      ).rows.map((x) => x.day);
    // O último ok é antigo: recupera só os 7 dias antes de 07/04 (06:15 em Lisboa).
    await runJobs(h.db, new Date("2026-04-07T05:15:00Z"));
    expect(await dias()).toEqual([
      "2026-03-31",
      "2026-04-01",
      "2026-04-02",
      "2026-04-03",
      "2026-04-04",
      "2026-04-05",
      "2026-04-06",
    ]);
    // 08/04 e 09/04 não correram: o fecho de 10/04 fecha 07/04 a 09/04, sem buracos nem repetições.
    await runJobs(h.db, new Date("2026-04-10T04:00:00Z"));
    expect((await dias()).slice(7)).toEqual(["2026-04-07", "2026-04-08", "2026-04-09"]);
  });

  it("grava auditoria com o canal job", async () => {
    const r = await h.db.query("select 1 from sistema.audit_log where channel = 'job'");
    expect(r.rowCount).toBeGreaterThan(0);
  });
});
