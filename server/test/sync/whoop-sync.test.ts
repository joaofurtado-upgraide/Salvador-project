import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ingestRawSync, upsertDailyMetrics } from "../../src/domain/ingest-sync.js";
import { addDays } from "../../src/domain/time.js";
import {
  backfillWhoop,
  syncWhoopWindow,
  type BackfillProgress,
} from "../../src/sync/whoop-sync.js";
import { AGORA, ANCORA, criarAmbiente, dados, semEsperas, type Ambiente } from "./helpers.js";

let a: Ambiente;
beforeEach(async () => {
  a = await criarAmbiente();
});
afterEach(async () => {
  await a.fechar();
});

const deps = () => ({ db: a.db, config: a.config, now: () => AGORA, clock: semEsperas });

interface Linha {
  day: string;
  metric: string;
  value: string;
  source_used: string;
  source_values: { whoop: number | null; oura: number | null };
  raw_sync_ids: string[];
}
async function metricas(): Promise<Linha[]> {
  const r = await a.db.query<Linha>(
    `select day::text as day, metric, value::text as value, source_used, source_values,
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

describe("histórico (backfill)", () => {
  it("reproduz as métricas e os treinos do gerador, em blocos de 30 dias", async () => {
    const d = dados();
    const progresso: BackfillProgress[] = [];
    const total = await backfillWhoop(deps(), addDays(d.days[0] as string, -1), (p) =>
      progresso.push(p),
    );
    expect(progresso.length).toBe(4);
    expect(progresso.map((p) => p.chunks)).toEqual([4, 4, 4, 4]);
    expect(total.days).toBeGreaterThan(80);

    const linhas = await metricas();
    const porChave = new Map(linhas.map((l) => [`${l.day}|${l.metric}`, l]));
    // O que a Whoop vê tem de bater, dia a dia e métrica a métrica, com o que o gerador diz.
    let esperadas = 0;
    for (const m of d.metrics) {
      if (m.source_values.whoop === null) continue;
      esperadas++;
      const l = porChave.get(`${m.day}|${m.metric}`);
      expect(l, `${m.day} ${m.metric}`).toBeDefined();
      expect(l?.source_values.whoop, `${m.day} ${m.metric}`).toBe(m.source_values.whoop);
      expect(l?.source_values.oura).toBeNull();
      expect(Number(l?.value)).toBe(m.source_values.whoop);
      expect(l?.source_used).toBe("whoop");
    }
    expect(linhas.length).toBe(esperadas);
    // A temperatura entra como desvio (a partir de 14 dias de dados).
    expect(linhas.some((l) => l.metric === "temperatura_desvio")).toBe(true);
    expect(linhas.some((l) => l.metric === "temperatura_pele_whoop")).toBe(true);

    const treinos = await a.db.query<{
      external_id: string;
      sport: string;
      strain: string;
      avg_hr: number;
      max_hr: number;
      kcal: string;
      raw_sync_id: string;
    }>(
      "select external_id, sport, strain::text, avg_hr, max_hr, kcal::text, raw_sync_id::text from factos.workout",
    );
    // O gerador põe o treino de hoje à noite, depois de "agora": ainda não existe para a Whoop.
    const ocorridos = d.workouts.filter((w) => w.started_at <= AGORA.toISOString());
    expect(ocorridos.length).toBe(d.workouts.length - 1);
    expect(treinos.rowCount).toBe(ocorridos.length);
    const porId = new Map(treinos.rows.map((t) => [t.external_id, t]));
    for (const w of ocorridos) {
      const t = porId.get(w.external_id);
      expect(t).toMatchObject({ sport: w.sport, avg_hr: w.avg_hr, max_hr: w.max_hr });
      expect(Number(t?.strain)).toBe(w.strain);
      expect(Number(t?.kcal)).toBe(w.kcal);
      expect(t?.raw_sync_id).toBeTruthy();
    }
  });

  it("arquiva cada página tal como veio, mais as medidas do corpo", async () => {
    await backfillWhoop(deps(), addDays(dados().days[0] as string, -1));
    const r = await a.db.query<{ endpoint: string; n: number }>(
      `select endpoint, count(*)::int as n from arquivo.raw_sync where source = 'whoop' group by endpoint`,
    );
    const por = new Map(r.rows.map((x) => [x.endpoint, x.n]));
    expect([...por.keys()].sort()).toEqual(
      ["body_measurement", "cycle", "recovery", "sleep", "workout"].sort(),
    );
    expect(por.get("body_measurement")).toBe(1);
    const pagina = await a.db.query<{ payload: { records: unknown[]; next_token: string | null } }>(
      "select payload from arquivo.raw_sync where endpoint = 'recovery' order by id limit 1",
    );
    expect(pagina.rows[0]?.payload.records.length).toBe(25);
    expect(pagina.rows[0]?.payload.next_token).toBeTruthy();
    // Cada métrica aponta para páginas do arquivo.
    const ids = (await metricas()).flatMap((l) => l.raw_sync_ids);
    expect(ids.length).toBeGreaterThan(0);
    expect(await contar("factos.daily_metric where cardinality(raw_sync_ids) = 0")).toBe(0);
  });
});

describe("janela do job", () => {
  it("pede os últimos 3 dias até agora e é idempotente", async () => {
    await syncWhoopWindow(deps());
    const pedido = a.api.requests.find((q) => q.path === "/v2/recovery");
    expect(pedido?.params.get("start")).toBe(
      new Date(AGORA.getTime() - 3 * 86_400_000).toISOString(),
    );
    expect(pedido?.params.get("end")).toBe(AGORA.toISOString());
    expect(pedido?.params.get("limit")).toBe("25");
    expect(pedido?.authorization).toBe("Bearer acesso-falso");

    const dias = new Set((await metricas()).map((l) => l.day));
    expect([...dias].sort()).toEqual([addDays(ANCORA, -2), addDays(ANCORA, -1), ANCORA]);
    const antes = await metricas();
    const rawAntes = await contar("arquivo.raw_sync");
    const treinosAntes = await contar("factos.workout");

    await syncWhoopWindow(deps());
    const depois = await metricas();
    expect(depois.map(semBruto)).toEqual(antes.map(semBruto));
    expect(await contar("factos.workout")).toBe(treinosAntes);
    // O arquivo só acrescenta: a repetição guarda as páginas outra vez, sem duplicar factos.
    expect(await contar("arquivo.raw_sync")).toBeGreaterThan(rawAntes);
  });

  it("depois do histórico, a janela não altera nenhum valor (a temperatura em desvio inclusive)", async () => {
    const d = dados();
    await backfillWhoop(deps(), addDays(d.days[0] as string, -1));
    const antes = (await metricas()).map(semBruto);
    await syncWhoopWindow(deps());
    expect((await metricas()).map(semBruto)).toEqual(antes);
  });

  it("PENDING_SCORE e UNSCORABLE nunca viram zero: a métrica fica sem valor", async () => {
    const d = dados();
    const dias = structuredClone(d.whoop);
    const hoje = dias[dias.length - 1] as (typeof dias)[number];
    const ontem = dias[dias.length - 2] as (typeof dias)[number];
    (hoje.recovery as unknown as Record<string, unknown>)["score_state"] = "PENDING_SCORE";
    delete (hoje.recovery as unknown as Record<string, unknown>)["score"];
    (ontem.sleep as unknown as Record<string, unknown>)["score_state"] = "UNSCORABLE";
    delete (ontem.sleep as unknown as Record<string, unknown>)["score"];
    a.api.days = dias;
    await syncWhoopWindow(deps());
    const l = await metricas();
    const tem = (dia: string, m: string) => l.some((x) => x.day === dia && x.metric === m);
    expect(tem(ANCORA, "whoop_recovery")).toBe(false);
    expect(tem(ANCORA, "hrv")).toBe(false);
    expect(tem(ANCORA, "sono_duracao")).toBe(true);
    expect(tem(ontem.day, "sono_duracao")).toBe(false);
    expect(tem(ontem.day, "whoop_recovery")).toBe(true);
    expect(l.every((x) => Number(x.value) !== 0 || x.metric === "temperatura_desvio")).toBe(true);
    // Quando a Whoop acaba de calcular, o valor aparece na execução seguinte.
    a.api.days = d.whoop;
    await syncWhoopWindow(deps());
    expect((await metricas()).some((x) => x.day === ANCORA && x.metric === "whoop_recovery")).toBe(
      true,
    );
  });

  it("junta o valor da Oura já gravado e aplica a regra de fonte (média, scores à parte)", async () => {
    const ctx = { channel: "seed", now: AGORA } as const;
    const [rawOura] = await ingestRawSync(a.db, ctx, [
      {
        source: "oura",
        endpoint: "sleep",
        range_from: "2026-12-10T00:00:00.000Z",
        range_to: "2026-12-14T00:00:00.000Z",
        fetched_at: "2026-12-13T08:00:00.000Z",
        payload: { data: [], next_token: null },
      },
    ]);
    const dia = addDays(ANCORA, -1);
    await upsertDailyMetrics(a.db, ctx, [
      {
        day: dia,
        metric: "hrv",
        value: 60,
        unit: "ms",
        source_used: "oura",
        source_values: { whoop: null, oura: 60 },
        divergent: false,
        raw_sync_ids: [rawOura as number],
      },
    ]);
    await syncWhoopWindow(deps());
    const hrv = (await metricas()).find((x) => x.day === dia && x.metric === "hrv");
    const w = hrv?.source_values.whoop as number;
    expect(w).toBeGreaterThan(0);
    expect(hrv?.source_values.oura).toBe(60);
    expect(hrv?.source_used).toBe("average");
    expect(Number(hrv?.value)).toBe(Math.round(((w + 60) / 2) * 10) / 10);
    // Fica a ligação ao bruto das duas marcas.
    expect(hrv?.raw_sync_ids).toContain(String(rawOura));
    expect(hrv?.raw_sync_ids.length).toBe(2);
    // Um score da Whoop não leva nada da Oura.
    const rec = (await metricas()).find((x) => x.day === dia && x.metric === "whoop_recovery");
    expect(rec?.source_values.oura).toBeNull();
    // Repetir não acumula ligações ao bruto.
    await syncWhoopWindow(deps());
    const hrv2 = (await metricas()).find((x) => x.day === dia && x.metric === "hrv");
    expect(hrv2?.raw_sync_ids.length).toBe(2);
  });

  it("respeita a fonte configurada para a métrica", async () => {
    const ctx = { channel: "seed", now: AGORA } as const;
    const dia = addDays(ANCORA, -1);
    await upsertDailyMetrics(a.db, ctx, [
      {
        day: dia,
        metric: "fc_repouso",
        value: 50,
        unit: "bpm",
        source_used: "oura",
        source_values: { whoop: null, oura: 50 },
        divergent: false,
        raw_sync_ids: [],
      },
    ]);
    const { Client } = await import("pg");
    const dono = new Client({ connectionString: a.tdb.ownerUrl });
    await dono.connect();
    await dono.query(
      "insert into factos.metric_source_config (metric, source) values ('fc_repouso', 'oura')",
    );
    await dono.end();
    await syncWhoopWindow(deps());
    const l = (await metricas()).find((x) => x.day === dia && x.metric === "fc_repouso");
    expect(l?.source_used).toBe("oura");
    expect(Number(l?.value)).toBe(50);
    expect(l?.source_values.whoop).not.toBeNull();
  });

  it("um erro da Whoop propaga-se sem gravar métricas", async () => {
    a.api.intercept(() => ({ status: 401 }));
    await expect(syncWhoopWindow(deps())).rejects.toMatchObject({ code: "unauthorized" });
    expect(await contar("factos.daily_metric")).toBe(0);
  });

  it("não escreve tokens nem dados no registo de auditoria", async () => {
    await syncWhoopWindow(deps());
    const r = await a.db.query<{ fields: string[]; channel: string }>(
      "select fields, channel from sistema.audit_log where action in ('ingest_raw_sync','upsert_daily_metrics','upsert_workouts')",
    );
    expect(r.rowCount).toBeGreaterThan(0);
    expect(new Set(r.rows.map((x) => x.channel))).toEqual(new Set(["job"]));
    expect(JSON.stringify(r.rows)).not.toContain("acesso-falso");
  });
});

describe("orçamento de tempo", () => {
  it("shouldStop pára entre endpoints: não pede os restantes e grava o que já tem", async () => {
    const completo = await syncWhoopWindow(deps());
    const pedidosCompleto = a.api.requests.length;
    await a.fechar();
    a = await criarAmbiente();
    let consultas = 0;
    const parcial = await syncWhoopWindow({
      ...deps(),
      shouldStop: () => ++consultas > 1,
    });
    expect(parcial.pages).toBeGreaterThan(0);
    expect(parcial.pages).toBeLessThan(completo.pages);
    expect(a.api.requests.length).toBeLessThan(pedidosCompleto);
  });
});
