import { describe, expect, it } from "vitest";
import { localDay, normalizeWhoop, type WhoopRecords } from "../../src/sync/normalize-whoop.js";

const vazio: WhoopRecords = { cycles: [], recoveries: [], sleeps: [], workouts: [] };

function sono(id: string, cycle: number, start: string, end: string, extra = {}) {
  return {
    id,
    cycle_id: cycle,
    start,
    end,
    timezone_offset: "+01:00",
    nap: false,
    score_state: "SCORED",
    score: {
      stage_summary: {
        total_in_bed_time_milli: 8 * 3_600_000,
        total_light_sleep_time_milli: 3 * 3_600_000,
        total_slow_wave_sleep_time_milli: 1.5 * 3_600_000,
        total_rem_sleep_time_milli: 2 * 3_600_000,
      },
      respiratory_rate: 14.2,
      sleep_performance_percentage: 90,
      sleep_efficiency_percentage: 93.5,
    },
    ...extra,
  };
}

describe("localDay", () => {
  it("usa o timezone_offset do registo (o dia é a data local em que acordou)", () => {
    expect(localDay("2026-07-15T23:30:00.000Z", "+01:00")).toBe("2026-07-16");
    expect(localDay("2026-07-15T23:30:00.000Z", "-03:00")).toBe("2026-07-15");
    expect(localDay("2026-07-15T23:30:00.000Z", "Z")).toBe("2026-07-15");
    expect(localDay("2026-07-15T23:30:00.000Z", "+05:30")).toBe("2026-07-16");
    // Sem desvio válido, Lisboa.
    expect(localDay("2026-07-15T23:30:00.000Z", undefined)).toBe("2026-07-16");
    expect(localDay("2026-01-15T23:30:00.000Z", "lixo")).toBe("2026-01-15");
  });
});

describe("normalizeWhoop", () => {
  it("o dia é o do fim do sono principal; o Recovery e o ciclo herdam-no", () => {
    const r = normalizeWhoop({
      ...vazio,
      sleeps: [
        {
          rawId: 11,
          record: sono("s1", 7, "2026-07-15T21:30:00.000Z", "2026-07-16T05:30:00.000Z"),
        },
      ],
      recoveries: [
        {
          rawId: 12,
          record: {
            cycle_id: 7,
            sleep_id: "s1",
            score_state: "SCORED",
            score: {
              recovery_score: 71,
              resting_heart_rate: 52,
              hrv_rmssd_milli: 68.3,
              spo2_percentage: 96.1,
              skin_temp_celsius: 33.6,
            },
          },
        },
      ],
      cycles: [
        {
          rawId: 13,
          record: {
            id: 7,
            start: "2026-07-15T21:30:00.000Z",
            end: null,
            timezone_offset: "+01:00",
            score_state: "SCORED",
            score: { strain: 12.4, kilojoule: 8368, step_count: 9000 },
          },
        },
      ],
    });
    expect(r.days).toHaveLength(1);
    const d = r.days[0]!;
    // 05:30 UTC com +01:00 é 06:30 locais do dia 16.
    expect(d.day).toBe("2026-07-16");
    expect(d.values).toMatchObject({
      hrv: 68.3,
      fc_repouso: 52,
      whoop_recovery: 71,
      sono_duracao: 390,
      sono_tempo_na_cama: 480,
      whoop_strain: 12.4,
      energia_total: 2000,
      passos: 9000,
      whoop_sleep_performance: 90,
    });
    expect(d.rawIds["hrv"]).toEqual([12]);
    expect(d.rawIds["sono_duracao"]).toEqual([11]);
    expect(d.rawIds["whoop_strain"]).toEqual([13]);
    // Sem 14 dias de temperatura não há desvio.
    expect(d.values["temperatura_desvio"]).toBeUndefined();
    expect(d.values["temperatura_pele_whoop"]).toBe(33.6);
  });

  it("as sestas não são o sono principal; o mais longo ganha", () => {
    const r = normalizeWhoop({
      ...vazio,
      sleeps: [
        {
          rawId: 1,
          record: sono("nap", 7, "2026-07-16T13:00:00.000Z", "2026-07-16T13:30:00.000Z", {
            nap: true,
          }),
        },
        {
          rawId: 2,
          record: sono("curto", 7, "2026-07-16T02:00:00.000Z", "2026-07-16T04:00:00.000Z"),
        },
        {
          rawId: 3,
          record: sono("longo", 7, "2026-07-15T21:00:00.000Z", "2026-07-16T05:00:00.000Z"),
        },
      ],
    });
    expect(r.days).toHaveLength(1);
    expect(r.days[0]?.rawIds["sono_duracao"]).toEqual([3]);
  });

  it("um ciclo em curso sem sono não entra; um ciclo fechado sem sono fica no ponto médio", () => {
    const r = normalizeWhoop({
      ...vazio,
      cycles: [
        {
          rawId: 1,
          record: {
            id: 1,
            start: "2026-07-15T22:00:00.000Z",
            end: null,
            timezone_offset: "+01:00",
            score_state: "SCORED",
            score: { strain: 3 },
          },
        },
        {
          rawId: 2,
          record: {
            id: 2,
            start: "2026-07-13T22:00:00.000Z",
            end: "2026-07-14T22:00:00.000Z",
            timezone_offset: "+01:00",
            score_state: "SCORED",
            score: { strain: 9 },
          },
        },
      ],
    });
    expect(r.days.map((d) => [d.day, d.values["whoop_strain"]])).toEqual([["2026-07-14", 9]]);
    expect(r.skipped).toBe(1);
  });

  it("um registo sem score ou com formato inesperado não dá valores nem zeros", () => {
    const r = normalizeWhoop({
      ...vazio,
      sleeps: [
        {
          rawId: 1,
          record: sono("s", 7, "2026-07-15T21:00:00.000Z", "2026-07-16T05:00:00.000Z", {
            score_state: "PENDING_SCORE",
            score: undefined,
          }),
        },
        { rawId: 2, record: { id: "lixo" } },
      ],
    });
    expect(r.days).toEqual([]);
    expect(r.skipped).toBe(1);
  });

  it("a temperatura entra como desvio face à mediana dos 30 dias anteriores, só com 14 dias", () => {
    const anteriores = new Map<string, number>();
    for (let i = 1; i <= 14; i++) {
      anteriores.set(`2026-07-${String(i).padStart(2, "0")}`, 33 + (i % 3) * 0.1); // 33, 33.1, 33.2...
    }
    const recoveries = [
      {
        rawId: 5,
        record: {
          cycle_id: 7,
          sleep_id: "s",
          score_state: "SCORED",
          score: { skin_temp_celsius: 34 },
        },
      },
    ];
    const sleeps = [
      { rawId: 4, record: sono("s", 7, "2026-07-15T21:00:00.000Z", "2026-07-16T05:00:00.000Z") },
    ];
    const com = normalizeWhoop({ ...vazio, sleeps, recoveries }, anteriores);
    const mediana = [...anteriores.values()].sort((a, b) => a - b);
    const m = (mediana[6]! + mediana[7]!) / 2;
    expect(com.days[0]?.values["temperatura_desvio"]).toBe(Math.round((34 - m) * 100) / 100);
    // 13 dias: não há desvio.
    anteriores.delete("2026-07-01");
    expect(
      normalizeWhoop({ ...vazio, sleeps, recoveries }, anteriores).days[0]?.values[
        "temperatura_desvio"
      ],
    ).toBeUndefined();
  });

  it("treinos: por identificador da marca, kcal a partir de kJ, sem score = sem números", () => {
    const r = normalizeWhoop({
      ...vazio,
      workouts: [
        {
          rawId: 9,
          record: {
            id: "w-1",
            start: "2026-07-16T17:00:00.000Z",
            end: "2026-07-16T17:45:00.000Z",
            sport_name: "running",
            score_state: "SCORED",
            score: { strain: 10.2, average_heart_rate: 140, max_heart_rate: 171, kilojoule: 1046 },
          },
        },
        {
          rawId: 9,
          record: {
            id: "w-2",
            start: "2026-07-17T17:00:00.000Z",
            end: "2026-07-17T17:45:00.000Z",
            sport_name: "yoga",
            score_state: "PENDING_SCORE",
          },
        },
      ],
    });
    expect(r.workouts).toEqual([
      {
        external_id: "w-1",
        started_at: "2026-07-16T17:00:00.000Z",
        ended_at: "2026-07-16T17:45:00.000Z",
        sport: "running",
        strain: 10.2,
        avg_hr: 140,
        max_hr: 171,
        kcal: 250,
        raw_sync_id: 9,
      },
      {
        external_id: "w-2",
        started_at: "2026-07-17T17:00:00.000Z",
        ended_at: "2026-07-17T17:45:00.000Z",
        sport: "yoga",
        strain: null,
        avg_hr: null,
        max_hr: null,
        kcal: null,
        raw_sync_id: 9,
      },
    ]);
  });
});
