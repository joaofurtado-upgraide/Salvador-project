import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { addDays } from "../../src/domain/time.js";
import { backfillOura, syncOuraWindow } from "../../src/sync/oura-sync.js";
import { METRIC_MERGE_LOCK_KEY } from "../../src/domain/metric-source.js";
import { backfillWhoop, syncWhoopWindow } from "../../src/sync/whoop-sync.js";
import { AGORA, ANCORA, criarAmbiente, dados, semEsperas, type Ambiente } from "./helpers.js";

let a: Ambiente;
beforeEach(async () => {
  a = await criarAmbiente({ oura: true });
});
afterEach(async () => {
  await a.fechar();
});

const deps = () => ({ db: a.db, config: a.config, now: () => AGORA, clock: semEsperas });
const inicio = () => addDays(dados().days[0] as string, -1);

interface Linha {
  day: string;
  metric: string;
  value: string;
  source_used: string;
  source_values: { whoop: number | null; oura: number | null };
  divergent: boolean;
  raw_sync_ids: string[];
}
async function metricas(): Promise<Linha[]> {
  const r = await a.db.query<Linha>(
    `select day::text as day, metric, value::text as value, source_used, source_values, divergent,
            raw_sync_ids::text[] as raw_sync_ids
       from factos.daily_metric order by day, metric`,
  );
  return r.rows;
}
const semBruto = (l: Linha) => ({ ...l, raw_sync_ids: undefined });
async function contar(sql: string): Promise<number> {
  const r = await a.db.query<{ n: number }>(`select count(*)::int as n from ${sql}`);
  return (r.rows[0] as { n: number }).n;
}

describe("histórico da Oura (backfill)", () => {
  it("reproduz, dia a dia e métrica a métrica, os valores Oura do gerador, em blocos de 30 dias", async () => {
    const d = dados();
    const progresso: number[] = [];
    const total = await backfillOura(deps(), inicio(), (p) => progresso.push(p.chunk));
    expect(progresso).toEqual([1, 2, 3, 4]);
    expect(total.days).toBeGreaterThan(80);

    const porChave = new Map((await metricas()).map((l) => [`${l.day}|${l.metric}`, l]));
    let esperadas = 0;
    for (const m of d.metrics) {
      if (m.source_values.oura === null) continue;
      esperadas++;
      const l = porChave.get(`${m.day}|${m.metric}`);
      expect(l, `${m.day} ${m.metric}`).toBeDefined();
      expect(l?.source_values.oura, `${m.day} ${m.metric}`).toBe(m.source_values.oura);
      expect(l?.source_values.whoop).toBeNull();
      expect(Number(l?.value)).toBe(m.source_values.oura);
      expect(l?.source_used).toBe("oura");
    }
    expect(porChave.size).toBe(esperadas);
    // Só scores da Oura, nenhum da Whoop.
    const chaves = new Set((await metricas()).map((l) => l.metric));
    expect(chaves.has("oura_readiness")).toBe(true);
    expect([...chaves].some((k) => k.startsWith("whoop_"))).toBe(false);
  });

  it("arquiva cada página tal como veio, incluindo o stress (só arquivado)", async () => {
    a.oura.extras["daily_stress"] = [
      { id: "s1", day: ANCORA, stress_high: 3600, recovery_high: 7200, day_summary: "restored" },
    ];
    await backfillOura(deps(), inicio());
    const r = await a.db.query<{ endpoint: string; n: number }>(
      `select endpoint, count(*)::int as n from arquivo.raw_sync where source = 'oura' group by endpoint`,
    );
    expect(r.rows.map((x) => x.endpoint).sort()).toEqual(
      [
        "daily_activity",
        "daily_readiness",
        "daily_sleep",
        "daily_spo2",
        "daily_stress",
        "sleep",
        "workout",
      ].sort(),
    );
    const pagina = await a.db.query<{ payload: { data: unknown[]; next_token: string | null } }>(
      "select payload from arquivo.raw_sync where endpoint = 'daily_sleep' order by id limit 1",
    );
    expect(pagina.rows[0]?.payload.data.length).toBe(25);
    expect(pagina.rows[0]?.payload.next_token).toBeTruthy();
    const stress = await a.db.query<{ payload: { data: { stress_high: number }[] } }>(
      "select payload from arquivo.raw_sync where endpoint = 'daily_stress' and payload->'data' <> '[]'::jsonb",
    );
    expect(stress.rows[0]?.payload.data[0]?.stress_high).toBe(3600);
    expect(await contar("factos.daily_metric where cardinality(raw_sync_ids) = 0")).toBe(0);
  });
});

describe("janela do job", () => {
  it("pede os últimos 3 dias de Lisboa até amanhã (end_date seguro nas duas hipóteses) e é idempotente", async () => {
    await syncOuraWindow(deps());
    const pedido = a.oura.requests.find((q) => q.path === "/v2/usercollection/daily_readiness");
    expect(pedido?.params.get("start_date")).toBe(addDays(ANCORA, -3));
    expect(pedido?.params.get("end_date")).toBe(addDays(ANCORA, 1));
    expect(pedido?.authorization).toBe("Bearer acesso-oura-falso");
    expect(pedido?.userAgent).toBe("health-hub");
    const antes = await metricas();
    const dias = new Set(antes.map((l) => l.day));
    expect([...dias].sort()).toEqual(
      [addDays(ANCORA, -3), addDays(ANCORA, -2), addDays(ANCORA, -1), ANCORA].filter((x) =>
        dias.has(x),
      ),
    );
    expect(dias.has(ANCORA)).toBe(true);
    const rawAntes = await contar("arquivo.raw_sync");
    await syncOuraWindow(deps());
    expect((await metricas()).map(semBruto)).toEqual(antes.map(semBruto));
    expect(await contar("arquivo.raw_sync")).toBeGreaterThan(rawAntes);
  });

  it("se a Oura tratar end_date como exclusivo, o dia de hoje entra na mesma", async () => {
    await a.fechar();
    a = await criarAmbiente({ oura: true, ouraOptions: { endDateInclusive: false } });
    await syncOuraWindow(deps());
    expect((await metricas()).some((l) => l.day === ANCORA && l.metric === "oura_readiness")).toBe(
      true,
    );
  });

  it("depois do histórico, a janela não altera nenhum valor", async () => {
    await backfillOura(deps(), inicio());
    const antes = (await metricas()).map(semBruto);
    await syncOuraWindow(deps());
    expect((await metricas()).map(semBruto)).toEqual(antes);
  });

  it("um score em falta (null) não vira zero e o valor aparece quando a Oura o calcula", async () => {
    const d = dados();
    const dias = structuredClone(d.oura);
    const hoje = dias[dias.length - 1] as (typeof dias)[number];
    (hoje.daily_readiness as unknown as Record<string, unknown>)["score"] = null;
    a.oura.days = dias;
    await syncOuraWindow(deps());
    const l = await metricas();
    expect(l.some((x) => x.day === ANCORA && x.metric === "oura_readiness")).toBe(false);
    expect(l.some((x) => x.day === ANCORA && x.metric === "hrv")).toBe(true);
    expect(l.every((x) => Number(x.value) !== 0 || x.metric === "temperatura_desvio")).toBe(true);
    a.oura.days = d.oura;
    await syncOuraWindow(deps());
    expect((await metricas()).some((x) => x.day === ANCORA && x.metric === "oura_readiness")).toBe(
      true,
    );
  });
});

describe("regra de fonte com as duas marcas", () => {
  async function esperadoDoGerador(): Promise<void> {
    const porChave = new Map((await metricas()).map((l) => [`${l.day}|${l.metric}`, l]));
    for (const m of dados().metrics) {
      const l = porChave.get(`${m.day}|${m.metric}`);
      expect(l, `${m.day} ${m.metric}`).toBeDefined();
      expect(l?.source_values, `${m.day} ${m.metric}`).toEqual(m.source_values);
      expect(l?.source_used, `${m.day} ${m.metric}`).toBe(m.source_used);
      expect(Number(l?.value) + 0, `${m.day} ${m.metric}`).toBe(m.value + 0);
      expect(l?.divergent, `${m.day} ${m.metric}`).toBe(m.divergent);
    }
    expect(porChave.size).toBe(dados().metrics.length);
  }

  it("Whoop primeiro, Oura depois: o resultado é o do gerador (média só com as duas fontes)", async () => {
    await backfillWhoop(deps(), inicio());
    await backfillOura(deps(), inicio());
    await esperadoDoGerador();
  });

  it("Oura primeiro, Whoop depois: o mesmo resultado", async () => {
    await backfillOura(deps(), inicio());
    await backfillWhoop(deps(), inicio());
    await esperadoDoGerador();
  });

  it("HRV: média quando as duas existem; só uma fonte quando falta a outra; scores nunca se misturam", async () => {
    await backfillWhoop(deps(), inicio());
    await backfillOura(deps(), inicio());
    const l = await metricas();
    const hrv = l.filter((x) => x.metric === "hrv");
    const ambas = hrv.filter(
      (x) => x.source_values.whoop !== null && x.source_values.oura !== null,
    );
    const so = hrv.filter((x) => x.source_values.whoop === null || x.source_values.oura === null);
    expect(ambas.length).toBeGreaterThan(50);
    expect(ambas.every((x) => x.source_used === "average")).toBe(true);
    expect(so.length).toBeGreaterThan(0);
    expect(so.every((x) => x.source_used !== "average")).toBe(true);
    // Readiness e Recovery são métricas diferentes, cada uma só com a sua marca.
    for (const x of l.filter((y) => y.metric === "oura_readiness")) {
      expect(x.source_values.whoop).toBeNull();
      expect(x.source_used).toBe("oura");
    }
    for (const x of l.filter((y) => y.metric === "whoop_recovery")) {
      expect(x.source_values.oura).toBeNull();
      expect(x.source_used).toBe("whoop");
    }
  });

  it("fica a ligação ao bruto das duas marcas e repetir não acumula", async () => {
    await backfillWhoop(deps(), inicio());
    await backfillOura(deps(), inicio());
    const marcas = async () => {
      const r = await a.db.query<{ n: number; fontes: string[] }>(
        `select cardinality(raw_sync_ids) as n,
                array(select distinct source from arquivo.raw_sync where id = any(raw_sync_ids) order by 1) as fontes
           from factos.daily_metric where metric = 'hrv' and source_used = 'average' order by day limit 1`,
      );
      return r.rows[0];
    };
    expect((await marcas())?.fontes).toEqual(["oura", "whoop"]);
    const antes = (await marcas())?.n;
    await syncOuraWindow(deps());
    expect((await marcas())?.n).toBe(antes);
  });

  it("respeita a fonte configurada para a métrica", async () => {
    const { Client } = await import("pg");
    const dono = new Client({ connectionString: a.tdb.ownerUrl });
    await dono.connect();
    await dono.query(
      "insert into factos.metric_source_config (metric, source) values ('fc_repouso', 'whoop')",
    );
    await dono.end();
    await backfillWhoop(deps(), inicio());
    await backfillOura(deps(), inicio());
    const l = (await metricas()).filter(
      (x) =>
        x.metric === "fc_repouso" &&
        x.source_values.whoop !== null &&
        x.source_values.oura !== null,
    );
    expect(l.length).toBeGreaterThan(50);
    expect(
      l.every((x) => x.source_used === "whoop" && Number(x.value) === x.source_values.whoop),
    ).toBe(true);
  });
});

describe("treinos da Oura", () => {
  const treino = {
    id: "abc-1",
    activity: "cycling",
    label: "Bicicleta",
    calories: 410.2,
    day: addDays(ANCORA, -1),
    start_datetime: `${addDays(ANCORA, -1)}T17:00:00+00:00`,
    end_datetime: `${addDays(ANCORA, -1)}T18:00:00+00:00`,
  };

  it("grava com origem oura, sem tocar nos da Whoop, e repetir não duplica", async () => {
    await backfillWhoop(deps(), inicio());
    const whoop = await contar("factos.workout where source = 'whoop'");
    a.oura.extras["workout"] = [treino];
    await syncOuraWindow(deps());
    await syncOuraWindow(deps());
    expect(await contar("factos.workout where source = 'oura'")).toBe(1);
    expect(await contar("factos.workout where source = 'whoop'")).toBe(whoop);
    const t = await a.db.query<{
      external_id: string;
      sport: string;
      kcal: string;
      strain: string | null;
    }>(
      "select external_id, sport, kcal::text, strain::text from factos.workout where source = 'oura'",
    );
    expect(t.rows[0]).toEqual({
      external_id: "oura:abc-1",
      sport: "Bicicleta",
      kcal: "410",
      strain: null,
    });
  });
});

describe("erros e auditoria", () => {
  it("um erro da Oura propaga-se sem gravar métricas", async () => {
    a.oura.intercept(() => ({ status: 401 }));
    await expect(syncOuraWindow(deps())).rejects.toMatchObject({ code: "unauthorized" });
    expect(await contar("factos.daily_metric")).toBe(0);
  });

  it("com OURA_ENABLED=false a sincronização recusa e não faz pedidos", async () => {
    await a.fechar();
    a = await criarAmbiente({ oura: true, config: { OURA_ENABLED: "false" } });
    await expect(syncOuraWindow(deps())).rejects.toMatchObject({ code: "INVALID_STATE" });
    expect(a.oura.requests).toHaveLength(0);
  });

  it("não escreve tokens nem dados no registo de auditoria", async () => {
    a.oura.extras["workout"] = [];
    await syncOuraWindow(deps());
    const r = await a.db.query<{ fields: string[]; channel: string }>(
      "select fields, channel from sistema.audit_log where action in ('ingest_raw_sync','upsert_daily_metrics','upsert_workouts')",
    );
    expect(r.rowCount).toBeGreaterThan(0);
    expect(new Set(r.rows.map((x) => x.channel))).toEqual(new Set(["job"]));
    expect(JSON.stringify(r.rows)).not.toContain("acesso-oura-falso");
  });
});

describe("trancador das escritas que juntam marcas (M2)", () => {
  it("a sincronização espera pelo trancador comum e depois grava; duas marcas em paralelo não perdem valores", async () => {
    // Quem tem o trancador (como set_metric_source) faz esperar as sincronizações.
    const dono = await a.pool.connect();
    await dono.query("begin");
    await dono.query("select pg_advisory_xact_lock($1)", [METRIC_MERGE_LOCK_KEY]);
    let acabou = false;
    const em = Promise.all([syncWhoopWindow(deps()), syncOuraWindow(deps())]).then(() => {
      acabou = true;
    });
    await new Promise((r) => setTimeout(r, 1500));
    expect(acabou).toBe(false);
    await dono.query("commit");
    dono.release();
    await em;
    expect(acabou).toBe(true);
    const r = await a.db.query<{ n: number }>(
      `select count(*)::int as n from factos.daily_metric
        where metric = 'hrv' and source_values->>'whoop' is not null and source_values->>'oura' is not null`,
    );
    expect(r.rows[0]!.n).toBeGreaterThan(0);
  });
});
