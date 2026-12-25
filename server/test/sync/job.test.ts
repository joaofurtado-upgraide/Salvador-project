import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { loadConfig } from "../../src/config.js";
import { runJobs, syncSlot } from "../../src/jobs.js";
import { criarAmbiente, semEsperas, type Ambiente } from "./helpers.js";

describe("syncSlot (hora de Lisboa)", () => {
  it("05:00 fecha o dia, 06:30 a 11:00 de 15 em 15 apanha a noite, 13:00 o meio do dia", () => {
    expect(syncSlot(new Date("2026-01-15T05:00:00Z"))).toBe("close");
    expect(syncSlot(new Date("2026-01-15T05:14:59Z"))).toBe("close");
    expect(syncSlot(new Date("2026-01-15T05:15:00Z"))).toBeNull();
    expect(syncSlot(new Date("2026-01-15T06:15:00Z"))).toBeNull();
    for (const h of ["06:30", "06:45", "08:00", "10:45", "11:00"]) {
      expect(syncSlot(new Date(`2026-01-15T${h}:00Z`)), h).toBe("morning");
    }
    expect(syncSlot(new Date("2026-01-15T11:15:00Z"))).toBeNull();
    expect(syncSlot(new Date("2026-01-15T13:00:00Z"))).toBe("midday");
    expect(syncSlot(new Date("2026-01-15T12:59:00Z"))).toBeNull();
  });

  it("no verão a hora é a de Lisboa (UTC+1)", () => {
    expect(syncSlot(new Date("2026-07-15T04:00:00Z"))).toBe("close");
    expect(syncSlot(new Date("2026-07-15T05:30:00Z"))).toBe("morning");
    expect(syncSlot(new Date("2026-07-15T12:00:00Z"))).toBe("midday");
    expect(syncSlot(new Date("2026-07-15T13:00:00Z"))).toBeNull();
    // Mudança de hora (2026-03-29): 05:00 em Lisboa já é UTC+1.
    expect(syncSlot(new Date("2026-03-29T04:00:00Z"))).toBe("close");
    expect(syncSlot(new Date("2026-03-29T05:00:00Z"))).toBeNull();
  });
});

let a: Ambiente;

async function jobRuns(): Promise<{ status: string; error_code: string | null; day: string }[]> {
  const r = await a.db.query<{ status: string; error_code: string | null; day: string }>(
    `select status, error_code, to_char(day, 'YYYY-MM-DD') as day from sistema.job_run
      where job = 'sync_wearables' order by day, started_at`,
  );
  return r.rows;
}
const deps = () => ({
  reader: null,
  sync: { config: a.config, clock: semEsperas },
});
async function recoveries(): Promise<number> {
  const r = await a.db.query<{ n: number }>(
    "select count(*)::int as n from factos.daily_metric where metric = 'whoop_recovery'",
  );
  return r.rows[0]!.n;
}

describe("job sync_wearables", () => {
  afterEach(async () => {
    await a.fechar();
  });

  describe("com a Whoop ligada", () => {
    beforeEach(async () => {
      a = await criarAmbiente();
    });

    it("corre em cada janela, grava os dados e regista ok", async () => {
      const r = await runJobs(a.db, new Date("2026-12-14T09:00:00Z"), deps());
      expect(r).toContainEqual({ job: "sync_wearables", result: "ok" });
      expect(await recoveries()).toBe(3);
      expect(await jobRuns()).toEqual([{ status: "ok", error_code: null, day: "2026-12-14" }]);
      // Sem o endpoint do corpo fora do fecho do dia.
      expect(a.api.requests.some((q) => q.path === "/v2/user/measurement/body")).toBe(false);
    });

    it("na janela da manhã pára quando o Recovery de hoje já chegou (sem rasto, sem pedidos)", async () => {
      await runJobs(a.db, new Date("2026-12-14T09:00:00Z"), deps());
      const pedidos = a.api.requests.length;
      const r = await runJobs(a.db, new Date("2026-12-14T09:15:00Z"), deps());
      expect(r).toContainEqual({ job: "sync_wearables", result: "already_done" });
      expect(a.api.requests.length).toBe(pedidos);
      expect(await jobRuns()).toHaveLength(1);
      // Às 13:00 volta a sincronizar (apanha correções e o Strain parcial).
      const meio = await runJobs(a.db, new Date("2026-12-14T13:00:00Z"), deps());
      expect(meio).toContainEqual({ job: "sync_wearables", result: "ok" });
      expect(a.api.requests.length).toBeGreaterThan(pedidos);
    });

    it("às 05:00 fecha o dia e arquiva as medidas do corpo", async () => {
      await runJobs(a.db, new Date("2026-12-14T05:00:00Z"), deps());
      expect(a.api.requests.some((q) => q.path === "/v2/user/measurement/body")).toBe(true);
      const r = await a.db.query(
        "select 1 from arquivo.raw_sync where endpoint = 'body_measurement'",
      );
      expect(r.rowCount).toBe(1);
    });

    it("fora das janelas não faz nada; sem deps.sync também não", async () => {
      await runJobs(a.db, new Date("2026-12-14T12:00:00Z"), deps());
      await runJobs(a.db, new Date("2026-12-14T06:30:00Z"), { reader: null });
      expect(a.api.requests).toHaveLength(0);
      expect(await jobRuns()).toEqual([]);
    });

    it("needs_relogin: skipped uma só vez por dia, sem pedidos e sem auditoria 'rejected'", async () => {
      await a.db.query(
        "update sistema.connection set status = 'needs_relogin' where brand = 'whoop'",
      );
      for (const h of ["06:30", "06:45", "07:00", "13:00"]) {
        const r = await runJobs(a.db, new Date(`2026-12-14T${h}:00Z`), deps());
        expect(r).toContainEqual({ job: "sync_wearables", result: "skipped" });
      }
      expect(await jobRuns()).toEqual([
        { status: "skipped", error_code: "needs_relogin", day: "2026-12-14" },
      ]);
      expect(a.api.requests).toHaveLength(0);
      const rej = await a.db.query("select 1 from sistema.audit_log where result = 'rejected'");
      expect(rej.rowCount).toBe(0);
      // No dia seguinte, outra linha.
      await runJobs(a.db, new Date("2026-12-15T09:00:00Z"), deps());
      expect((await jobRuns()).map((x) => x.day)).toEqual(["2026-12-14", "2026-12-15"]);
    });

    it("invalid_grant no refresh durante o job passa a needs_relogin (skipped) sem erro", async () => {
      const { startFakeBrand } = await import("../helpers/fake-brand.js");
      const marca = await startFakeBrand();
      try {
        marca.respond(() => ({ status: 400, body: { error: "invalid_grant" } }));
        await a.db.query(
          "update sistema.connection set expires_at = '2020-01-01' where brand = 'whoop'",
        );
        const config = loadConfig({
          NODE_ENV: "test",
          TOKEN_ENCRYPTION_KEY: (await import("./helpers.js")).chave.toString("base64"),
          WHOOP_CLIENT_ID: "x",
          WHOOP_CLIENT_SECRET: "y",
          WHOOP_API_URL: a.api.baseUrl,
          WHOOP_TOKEN_URL: marca.tokenUrl,
        });
        const r = await runJobs(a.db, new Date("2026-12-14T06:30:00Z"), {
          reader: null,
          sync: { config, clock: semEsperas },
        });
        expect(r).toContainEqual({ job: "sync_wearables", result: "skipped" });
        expect(await jobRuns()).toEqual([
          { status: "skipped", error_code: "needs_relogin", day: "2026-12-14" },
        ]);
        const l = await a.db.query<{ status: string }>(
          "select status from sistema.connection where brand = 'whoop'",
        );
        expect(l.rows[0]?.status).toBe("needs_relogin");
      } finally {
        await marca.close();
      }
    });

    it("um erro da Whoop fica registado (só o código) e o job falha", async () => {
      a.api.intercept(() => ({ status: 401 }));
      await expect(runJobs(a.db, new Date("2026-12-14T09:00:00Z"), deps())).rejects.toMatchObject({
        code: "unauthorized",
      });
      expect(await jobRuns()).toEqual([
        { status: "error", error_code: "whoop:unauthorized", day: "2026-12-14" },
      ]);
    });
  });

  describe("401 persistente", () => {
    it("regista-se uma vez por mudança de estado, não em cada janela; o erro continua a subir", async () => {
      a = await criarAmbiente();
      a.api.intercept(() => ({ status: 401 }));
      for (const h of ["09:00", "09:15", "09:30"]) {
        await expect(runJobs(a.db, new Date(`2026-12-14T${h}:00Z`), deps())).rejects.toMatchObject({
          code: "unauthorized",
        });
      }
      expect(await jobRuns()).toEqual([
        { status: "error", error_code: "whoop:unauthorized", day: "2026-12-14" },
      ]);
      // Voltou a funcionar (ok) e falhou de novo: é uma mudança de estado, regista-se.
      a.api.intercept(null);
      await runJobs(a.db, new Date("2026-12-14T09:45:00Z"), deps());
      a.api.intercept(() => ({ status: 401 }));
      await expect(runJobs(a.db, new Date("2026-12-14T13:00:00Z"), deps())).rejects.toMatchObject({
        code: "unauthorized",
      });
      expect((await jobRuns()).map((x) => x.status)).toEqual(["error", "ok", "error"]);
    });
  });

  describe("orçamento de tempo", () => {
    it("sem tempo para os jobs seguintes, o sync_wearables espera: sem pedidos nem rasto", async () => {
      a = await criarAmbiente();
      const r = await runJobs(a.db, new Date("2026-12-14T09:00:00Z"), {
        ...deps(),
        deadline: Date.now() + 5 * 60 * 1000,
      });
      expect(r).toContainEqual({ job: "sync_wearables", result: "waiting" });
      expect(a.api.requests).toHaveLength(0);
      expect(await jobRuns()).toEqual([]);
    });

    it("com tempo de sobra sincroniza como antes", async () => {
      a = await criarAmbiente();
      const r = await runJobs(a.db, new Date("2026-12-14T09:00:00Z"), {
        ...deps(),
        deadline: Date.now() + 14 * 60 * 1000,
      });
      expect(r).toContainEqual({ job: "sync_wearables", result: "ok" });
    });
  });

  describe("sem ligação ou sem credenciais", () => {
    it("sem credenciais da marca: skipped/not_configured uma vez por dia, sem tocar na ligação", async () => {
      a = await criarAmbiente({ ligar: false });
      const semMarca = { config: loadConfig({ NODE_ENV: "test" }), clock: semEsperas };
      for (const h of ["06:30", "06:45", "13:00"]) {
        await runJobs(a.db, new Date(`2026-12-14T${h}:00Z`), { reader: null, sync: semMarca });
      }
      expect(await jobRuns()).toEqual([
        { status: "skipped", error_code: "not_configured", day: "2026-12-14" },
      ]);
      expect(a.api.requests).toHaveLength(0);
    });

    it("com credenciais mas nunca ligada: skipped/not_connected uma vez por dia", async () => {
      a = await criarAmbiente({ ligar: false });
      for (const h of ["06:30", "06:45"]) {
        await runJobs(a.db, new Date(`2026-12-14T${h}:00Z`), deps());
      }
      expect(await jobRuns()).toEqual([
        { status: "skipped", error_code: "not_connected", day: "2026-12-14" },
      ]);
      const rej = await a.db.query("select 1 from sistema.audit_log where result = 'rejected'");
      expect(rej.rowCount).toBe(0);
    });
  });
});

describe("job sync_wearables com a Oura", () => {
  afterEach(async () => {
    await a.fechar();
  });
  const doze = new Date("2026-12-14T09:00:00Z");
  const oura = async (n = "oura_readiness") =>
    (
      await a.db.query<{ n: number }>(
        "select count(*)::int as n from factos.daily_metric where metric = $1",
        [n],
      )
    ).rows[0]!.n;

  it("sincroniza as duas marcas na mesma janela e regista uma só linha ok", async () => {
    a = await criarAmbiente({ oura: true });
    const r = await runJobs(a.db, doze, deps());
    expect(r).toContainEqual({ job: "sync_wearables", result: "ok" });
    expect(await recoveries()).toBe(3);
    expect(await oura()).toBeGreaterThanOrEqual(3);
    expect(a.oura.requests.length).toBeGreaterThan(0);
    expect(await jobRuns()).toEqual([{ status: "ok", error_code: null, day: "2026-12-14" }]);
    // Os valores das duas marcas juntam-se no mesmo dia (média do HRV).
    const m = await a.db.query<{ source_used: string }>(
      "select source_used from factos.daily_metric where metric = 'hrv' and day = '2026-12-14'",
    );
    expect(m.rows[0]?.source_used).toBe("average");
  });

  it("OURA_ENABLED=false: o job não chama a Oura (e a Whoop sincroniza como antes)", async () => {
    a = await criarAmbiente({ oura: true, config: { OURA_ENABLED: "false" } });
    const r = await runJobs(a.db, doze, deps());
    expect(r).toContainEqual({ job: "sync_wearables", result: "ok" });
    expect(a.oura.requests).toHaveLength(0);
    expect(await oura()).toBe(0);
    expect(await recoveries()).toBe(3);
    expect(await jobRuns()).toEqual([{ status: "ok", error_code: null, day: "2026-12-14" }]);
  });

  it("OURA_ENABLED=false e sem Whoop: skipped/not_configured, sem pedidos", async () => {
    a = await criarAmbiente({ oura: true, ligar: false });
    const semWhoop = {
      config: loadConfig({
        NODE_ENV: "test",
        OURA_ENABLED: "false",
        OURA_CLIENT_ID: "i",
        OURA_CLIENT_SECRET: "s",
        TOKEN_ENCRYPTION_KEY: (await import("./helpers.js")).chave.toString("base64"),
        OURA_API_URL: a.oura.baseUrl,
      }),
      clock: semEsperas,
    };
    await runJobs(a.db, doze, { reader: null, sync: semWhoop });
    expect(await jobRuns()).toEqual([
      { status: "skipped", error_code: "not_configured", day: "2026-12-14" },
    ]);
    expect(a.oura.requests).toHaveLength(0);
  });

  it("só a Oura configurada e ligada: sincroniza a Oura sem tocar na Whoop", async () => {
    a = await criarAmbiente({ oura: true, ligar: false });
    const soOura = {
      config: loadConfig({
        NODE_ENV: "test",
        OURA_CLIENT_ID: "i",
        OURA_CLIENT_SECRET: "s",
        TOKEN_ENCRYPTION_KEY: (await import("./helpers.js")).chave.toString("base64"),
        OURA_API_URL: a.oura.baseUrl,
        OURA_TOKEN_URL: "http://127.0.0.1:1/token",
      }),
      clock: semEsperas,
    };
    const r = await runJobs(a.db, doze, { reader: null, sync: soOura });
    expect(r).toContainEqual({ job: "sync_wearables", result: "ok" });
    expect(a.api.requests).toHaveLength(0);
    expect(await oura()).toBeGreaterThanOrEqual(3);
  });

  it("Oura em needs_relogin: skipped uma só vez por dia, sem pedidos à Oura; a Whoop sincroniza", async () => {
    a = await criarAmbiente({ oura: true });
    await a.db.query("update sistema.connection set status = 'needs_relogin' where brand = 'oura'");
    for (const h of ["06:30", "06:45", "13:00"]) {
      await runJobs(a.db, new Date(`2026-12-14T${h}:00Z`), deps());
    }
    expect(a.oura.requests).toHaveLength(0);
    expect(await recoveries()).toBe(3);
    const l = await jobRuns();
    expect(l.filter((x) => x.status === "skipped")).toEqual([
      { status: "skipped", error_code: "needs_relogin", day: "2026-12-14" },
    ]);
    const rej = await a.db.query("select 1 from sistema.audit_log where result = 'rejected'");
    expect(rej.rowCount).toBe(0);
  });

  it("Oura nunca ligada: skipped/not_connected e a Whoop segue", async () => {
    a = await criarAmbiente({ oura: true, ligarOura: false });
    await runJobs(a.db, doze, deps());
    expect(a.oura.requests).toHaveLength(0);
    expect((await jobRuns()).map((x) => x.error_code).sort()).toEqual(["not_connected", null]);
  });

  it("na manhã, cada marca pára no seu score: com o Readiness em falta só a Oura volta a pedir", async () => {
    a = await criarAmbiente({ oura: true });
    await runJobs(a.db, doze, deps());
    const whoop = a.api.requests.length;
    const ouraPedidos = a.oura.requests.length;
    // Tudo feito: a janela seguinte não faz pedidos.
    const r = await runJobs(a.db, new Date("2026-12-14T09:15:00Z"), deps());
    expect(r).toContainEqual({ job: "sync_wearables", result: "already_done" });
    expect(a.api.requests.length).toBe(whoop);
    expect(a.oura.requests.length).toBe(ouraPedidos);
    // O Readiness de hoje desaparece (a Oura ainda não sincronizou): só a Oura volta a pedir.
    const dono = new (await import("pg")).Client({ connectionString: a.tdb.ownerUrl });
    await dono.connect();
    await dono.query(
      "delete from factos.daily_metric where metric = 'oura_readiness' and day = '2026-12-14'",
    );
    await dono.end();
    const r2 = await runJobs(a.db, new Date("2026-12-14T09:30:00Z"), deps());
    expect(r2).toContainEqual({ job: "sync_wearables", result: "ok" });
    expect(a.api.requests.length).toBe(whoop);
    expect(a.oura.requests.length).toBeGreaterThan(ouraPedidos);
  });

  it("um erro da Oura fica registado (só o código), não impede a Whoop e o job falha", async () => {
    a = await criarAmbiente({ oura: true });
    a.oura.intercept(() => ({ status: 403 }));
    await expect(runJobs(a.db, doze, deps())).rejects.toMatchObject({ code: "forbidden" });
    expect(await jobRuns()).toEqual([
      { status: "error", error_code: "oura:forbidden", day: "2026-12-14" },
    ]);
    expect(await recoveries()).toBe(3);
  });
});
