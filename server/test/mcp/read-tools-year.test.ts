import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { addDays } from "../../src/domain/time.js";
import { generate } from "../../src/seed/generate.js";
import { loadSeed } from "../../src/seed/load.js";
import { createMigratedDatabase, type TestDatabase } from "../helpers/db.js";
import { openAppDb } from "../helpers/domain.js";
import { ANCORA, criarCliente, type Cliente } from "../helpers/read-tools.js";

const data = generate({ seed: "teste-ano", anchorDate: ANCORA, days: 365 });
let tdb: TestDatabase;
let h: ReturnType<typeof openAppDb>;
let cliente: Cliente;

beforeAll(async () => {
  tdb = await createMigratedDatabase();
  h = openAppDb(tdb.appUrl);
  await loadSeed(h.db, data);
  cliente = criarCliente(h.db);
}, 300_000);
afterAll(async () => {
  await h.pool.end();
  await tdb.drop();
});

describe("um ano de dados", () => {
  it("1 ano de hrv com auto devolve semanas e menos de 100 000 caracteres", async () => {
    const r = await cliente.chamar("get_metrics", {
      metrics: ["hrv"],
      from: addDays(ANCORA, -364),
      to: ANCORA,
    });
    const m = r.body.result.structuredContent.metrics[0];
    expect(m.granularity).toBe("week");
    expect(m.series.length).toBeGreaterThanOrEqual(52);
    expect(m.series.length).toBeLessThanOrEqual(54);
    expect(r.body.result.structuredContent.truncated).toBe(false);
    expect(JSON.stringify(r.body.result.structuredContent).length).toBeLessThan(100_000);
  });

  it("máximo: 6 métricas, 1 ano, por dia, fica abaixo de 100 000 caracteres", async () => {
    const r = await cliente.chamar("get_metrics", {
      metrics: ["hrv", "passos", "energia_total", "sono_duracao", "sono_rem", "temperatura_desvio"],
      from: addDays(ANCORA, -364),
      to: ANCORA,
      granularity: "day",
    });
    const sc = r.body.result.structuredContent;
    expect(sc.truncated).toBe(true);
    const total = (sc.metrics as Array<{ series: unknown[] }>).reduce(
      (a, m) => a + m.series.length,
      0,
    );
    expect(total).toBeGreaterThanOrEqual(790); // 6 x floor(800/6) = 798
    expect(total).toBeLessThanOrEqual(800);
    expect(JSON.stringify(sc).length).toBeLessThan(100_000);
    expect(r.body.result.content[0].text.length).toBeLessThan(100_000);
  });

  it("máximo com scores de marca: fica abaixo de 100 000 caracteres", async () => {
    const r = await cliente.chamar("get_metrics", {
      metrics: [
        "whoop_recovery",
        "whoop_strain",
        "whoop_sleep_performance",
        "oura_readiness",
        "oura_sleep_score",
        "oura_activity_score",
      ],
      from: addDays(ANCORA, -364),
      to: ANCORA,
      granularity: "day",
    });
    const sc = r.body.result.structuredContent;
    expect(sc.truncated).toBe(true);
    const total = (sc.metrics as Array<{ series: unknown[] }>).reduce(
      (a, m) => a + m.series.length,
      0,
    );
    expect(total).toBeGreaterThanOrEqual(790); // 6 x floor(800/6) = 798
    expect(total).toBeLessThanOrEqual(800);
    expect(JSON.stringify(sc).length).toBeLessThan(100_000);
    expect(r.body.result.content[0].text.length).toBeLessThan(100_000);
  });

  it("temperaturas mantêm 2 casas decimais", async () => {
    const r = await cliente.chamar("get_metrics", {
      metrics: ["temperatura_pele_whoop"],
      from: addDays(ANCORA, -20),
      to: ANCORA,
      granularity: "day",
    });
    const serie = r.body.result.structuredContent.metrics[0].series as Array<{
      period_start: string;
      whoop: number;
    }>;
    const esperado = new Map(
      data.metrics
        .filter((m) => m.metric === "temperatura_pele_whoop")
        .map((m) => [m.day, m.source_values.whoop]),
    );
    expect(serie.length).toBeGreaterThan(10);
    for (const p of serie) expect(p.whoop).toBeCloseTo(esperado.get(p.period_start) as number, 2);
    // Pelo menos um valor precisa mesmo da 2.ª casa (senão o teste não provava nada).
    expect(serie.some((p) => Math.round(p.whoop * 10) / 10 !== p.whoop)).toBe(true);
  });

  it("get_measurements com o máximo de dados do seed cabe em 100 000 caracteres", async () => {
    const r = await cliente.chamar("get_measurements", {
      type: "blood_pressure",
      from: addDays(ANCORA, -364),
      to: ANCORA,
    });
    expect(r.body.result.content[0].text.length).toBeLessThan(100_000);
  });
});
