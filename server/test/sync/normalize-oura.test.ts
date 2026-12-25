import { beforeAll, describe, expect, it } from "vitest";
import { generate, type GeneratedData } from "../../src/seed/generate.js";
import { normalizeOura, type OuraRecords } from "../../src/sync/normalize-oura.js";

let data: GeneratedData;
beforeAll(() => {
  data = generate({ seed: "normalize-oura", anchorDate: "2026-12-14", days: 60 });
});

function registos(d: GeneratedData): OuraRecords {
  const com = (f: (x: GeneratedData["oura"][number]) => unknown, rawId: number) =>
    d.oura.map((x) => ({ rawId, record: f(x) }));
  return {
    sleeps: com((x) => x.sleep, 1),
    dailySleep: com((x) => x.daily_sleep, 2),
    dailyReadiness: com((x) => x.daily_readiness, 3),
    dailySpo2: com((x) => x.daily_spo2, 4),
    dailyActivity: com((x) => x.daily_activity, 5),
    workouts: [],
  };
}
const vazio: OuraRecords = {
  sleeps: [],
  dailySleep: [],
  dailyReadiness: [],
  dailySpo2: [],
  dailyActivity: [],
  workouts: [],
};

describe("normalizeOura", () => {
  it("reproduz, dia a dia e métrica a métrica, os valores Oura do gerador", async () => {
    const r = normalizeOura(registos(data));
    expect(r.skipped).toBe(0);
    const porDia = new Map(r.days.map((x) => [x.day, x]));
    let esperadas = 0;
    for (const m of data.metrics) {
      if (m.source_values.oura === null) continue;
      esperadas++;
      expect(porDia.get(m.day)?.values[m.metric], `${m.day} ${m.metric}`).toBe(
        m.source_values.oura,
      );
    }
    expect(Object.values(r.days).reduce((n, d) => n + Object.keys(d.values).length, 0)).toBe(
      esperadas,
    );
  });

  it("liga cada métrica à página de arquivo do registo de onde vem", () => {
    const d = normalizeOura(registos(data)).days[10]!;
    expect(d.rawIds["hrv"]).toEqual([1]);
    expect(d.rawIds["oura_sleep_score"]).toEqual([2]);
    expect(d.rawIds["oura_readiness"]).toEqual([3]);
    expect(d.rawIds["temperatura_desvio"]).toEqual([3]);
    expect(d.rawIds["spo2"]).toEqual([4]);
    expect(d.rawIds["passos"]).toEqual([5]);
  });

  it("o Readiness fica como oura_readiness: nenhuma métrica da Whoop sai daqui", () => {
    const chaves = new Set(
      normalizeOura(registos(data)).days.flatMap((d) => Object.keys(d.values)),
    );
    expect(chaves.has("oura_readiness")).toBe(true);
    expect([...chaves].some((k) => k.startsWith("whoop_"))).toBe(false);
    expect(chaves.has("temperatura_pele_whoop")).toBe(false);
  });

  it("durações em segundos passam a minutos com uma casa", () => {
    const r = normalizeOura({
      ...vazio,
      sleeps: [
        {
          rawId: 1,
          record: {
            day: "2026-12-10",
            type: "long_sleep",
            total_sleep_duration: 27_000,
            time_in_bed: 28_800,
            deep_sleep_duration: 5_430,
            rem_sleep_duration: 5_400,
            light_sleep_duration: 16_170,
            efficiency: 94,
            average_hrv: 61,
            lowest_heart_rate: 48,
            average_breath: 14.6,
          },
        },
      ],
    });
    expect(r.days).toEqual([
      {
        day: "2026-12-10",
        values: {
          hrv: 61,
          fc_repouso: 48,
          sono_duracao: 450,
          sono_tempo_na_cama: 480,
          sono_profundo: 90.5,
          sono_rem: 90,
          sono_leve: 269.5,
          sono_eficiencia: 94,
          freq_respiratoria: 14.6,
        },
        rawIds: expect.any(Object),
      },
    ]);
  });

  it("só o sono long_sleep conta: sestas, descanso e apagados ficam de fora; fica o mais longo", () => {
    const sono = (id: string, type: string, total: number) => ({
      rawId: 1,
      record: {
        id,
        day: "2026-12-10",
        type,
        total_sleep_duration: total,
        average_hrv: total / 1000,
      },
    });
    const r = normalizeOura({
      ...vazio,
      sleeps: [
        sono("a", "late_nap", 3_000),
        sono("b", "long_sleep", 20_000),
        sono("c", "long_sleep", 26_000),
        sono("d", "deleted", 40_000),
        sono("e", "rest", 900),
      ],
    });
    expect(r.days).toHaveLength(1);
    expect(r.days[0]?.values["hrv"]).toBe(26);
    expect(r.skipped).toBe(4);
  });

  it("sem score ou sem campo dá sem valor, nunca zero", () => {
    const r = normalizeOura({
      ...vazio,
      dailyReadiness: [
        { rawId: 3, record: { day: "2026-12-10", score: null, temperature_deviation: null } },
      ],
      dailySleep: [{ rawId: 2, record: { day: "2026-12-10" } }],
      dailyActivity: [{ rawId: 5, record: { day: "2026-12-10", steps: "muitos", score: 77 } }],
    });
    expect(r.days).toEqual([
      {
        day: "2026-12-10",
        values: { oura_activity_score: 77 },
        rawIds: { oura_activity_score: [5] },
      },
    ]);
  });

  it("registos sem dia válido são ignorados e contados", () => {
    const r = normalizeOura({
      ...vazio,
      dailySleep: [
        { rawId: 2, record: { day: "ontem", score: 80 } },
        { rawId: 2, record: null },
        { rawId: 2, record: { day: "2026-12-10", score: 80 } },
      ],
    });
    expect(r.days.map((d) => d.day)).toEqual(["2026-12-10"]);
    expect(r.skipped).toBe(2);
  });

  it("treinos: identificador com prefixo, desporto pelo rótulo, sem strain nem FC", () => {
    const r = normalizeOura({
      ...vazio,
      workouts: [
        {
          rawId: 9,
          record: {
            id: "w1",
            activity: "running",
            label: "Corrida",
            calories: 312.4,
            day: "2026-12-10",
            start_datetime: "2026-12-10T18:00:00+00:00",
            end_datetime: "2026-12-10T18:45:00+00:00",
          },
        },
        {
          rawId: 9,
          record: {
            id: "w2",
            activity: "walking",
            start_datetime: "2026-12-10T08:00:00+00:00",
            end_datetime: "2026-12-10T08:20:00+00:00",
          },
        },
        { rawId: 9, record: { id: "w3", start_datetime: "ontem" } },
      ],
    });
    expect(r.workouts).toEqual([
      {
        external_id: "oura:w1",
        started_at: "2026-12-10T18:00:00+00:00",
        ended_at: "2026-12-10T18:45:00+00:00",
        sport: "Corrida",
        strain: null,
        avg_hr: null,
        max_hr: null,
        kcal: 312,
        raw_sync_id: 9,
      },
      expect.objectContaining({ external_id: "oura:w2", sport: "walking", kcal: null }),
    ]);
    expect(r.skipped).toBe(1);
  });
});
