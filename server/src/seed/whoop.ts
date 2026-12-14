// Vista Whoop da verdade diária, no formato das respostas da API v2 (milissegundos, ids,
// score_state). Os scores são de fórmulas próprias da Whoop, nunca derivados dos da Oura.

import { instantMs, isoUtc, offsetText } from "./dates.js";
import type { Rng } from "./rng.js";
import type { DayTruth } from "./truth.js";

export interface WhoopCycle {
  id: number;
  user_id: number;
  created_at: string;
  updated_at: string;
  start: string;
  end: string | null;
  timezone_offset: string;
  score_state: "SCORED";
  score: {
    strain: number;
    kilojoule: number;
    average_heart_rate: number;
    max_heart_rate: number;
    step_count: number;
  };
}

export interface WhoopRecovery {
  cycle_id: number;
  sleep_id: string;
  user_id: number;
  created_at: string;
  updated_at: string;
  score_state: "SCORED";
  score: {
    user_calibrating: boolean;
    recovery_score: number;
    resting_heart_rate: number;
    hrv_rmssd_milli: number;
    spo2_percentage: number;
    skin_temp_celsius: number;
  };
}

export interface WhoopSleep {
  id: string;
  cycle_id: number;
  user_id: number;
  created_at: string;
  updated_at: string;
  start: string;
  end: string;
  timezone_offset: string;
  nap: boolean;
  score_state: "SCORED";
  score: {
    stage_summary: {
      total_in_bed_time_milli: number;
      total_awake_time_milli: number;
      total_no_data_time_milli: number;
      total_light_sleep_time_milli: number;
      total_slow_wave_sleep_time_milli: number;
      total_rem_sleep_time_milli: number;
      sleep_cycle_count: number;
      disturbance_count: number;
    };
    respiratory_rate: number;
    sleep_performance_percentage: number;
    sleep_consistency_percentage: number;
    sleep_efficiency_percentage: number;
  };
}

export interface WhoopWorkout {
  id: string;
  user_id: number;
  created_at: string;
  updated_at: string;
  start: string;
  end: string;
  timezone_offset: string;
  sport_name: string;
  sport_id: number;
  score_state: "SCORED";
  score: {
    strain: number;
    average_heart_rate: number;
    max_heart_rate: number;
    kilojoule: number;
    percent_recorded: number;
  };
}

export interface WhoopDay {
  day: string;
  cycle: WhoopCycle;
  recovery: WhoopRecovery;
  sleep: WhoopSleep;
  workouts: WhoopWorkout[];
}

const USER_ID = 10129;
const MS_MIN = 60_000;
const r1 = (v: number) => Math.round(v * 10) / 10;
const r2 = (v: number) => Math.round(v * 100) / 100;
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const media = (xs: number[], por: number) =>
  xs.length >= 5 ? xs.reduce((a, b) => a + b, 0) / xs.length : por;

export function buildWhoop(rng: Rng, truth: DayTruth[]): WhoopDay[] {
  const r = rng.fork("whoop");
  const out: WhoopDay[] = [];
  const hrvHist: number[] = [];
  const rhrHist: number[] = [];

  truth.forEach((t, i) => {
    const proximo = truth[i + 1];
    // Os valores da vista são sempre sorteados, para o resto da sequência não depender dos dias sem dados.
    const ruido = {
      hrv: r.normal(),
      rhr: r.normal(),
      temp: r.normal(),
      resp: r.normal(),
      spo2: r.normal(),
      rec: r.normal(),
      sws: r.normal(),
      rem: r.normal(),
      cons: r.normal(),
      hr: r.int(60, 72),
    };
    const ids = { sleep: r.uuid(), workout: r.uuid() };
    if (t.missingWhoop) return;

    const hoje = t.offset === 0;
    const sonoMin = t.sleepMin + t.sleepDiffMin / 2;
    const tibMin = t.tibMin + t.sleepDiffMin / 2;
    const fimMs = instantMs(t.day, t.wakeMin, t.tz);
    const inicioMs = fimMs - Math.round(tibMin * MS_MIN);
    const tzTexto = offsetText(t.tz);
    const cicloId = 940_000_000 + t.offset + 1000;

    const hrv = r2(t.hrv + 4 + (hoje ? 0 : ruido.hrv));
    const rhr = Math.round(t.rhr + 1 + (hoje ? 0 : 0.5 * ruido.rhr));
    const temp = r2(33.5 + t.tempDev + 0.08 * ruido.temp);
    const spo2 = r1(clamp(t.spo2 + 0.1 + 0.2 * ruido.spo2, 85, 100));

    const sonoMs = Math.round(sonoMin * MS_MIN);
    const sws = Math.round(sonoMs * clamp(0.17 + 0.02 * ruido.sws, 0.1, 0.25));
    const rem = Math.round(sonoMs * clamp(0.22 + 0.02 * ruido.rem, 0.12, 0.3));
    const light = sonoMs - sws - rem;
    const tibMs = Math.round(tibMin * MS_MIN);
    const eficiencia = r2((sonoMs / tibMs) * 100);

    // Recovery: HRV e FC face à média Whoop de 30 dias, sono e temperatura.
    const hrvMedia = media(hrvHist.slice(-30), 69.5);
    const rhrMedia = media(rhrHist.slice(-30), 53);
    const bruto =
      70 +
      100 * (hrv / hrvMedia - 1) -
      2.5 * (rhr - rhrMedia) +
      0.05 * (sonoMin - 420) -
      45 * Math.max(0, Math.abs(t.tempDev) - 0.25) +
      2.5 * ruido.rec;
    const recovery = t.recoveryTarget ?? Math.round(clamp(bruto, 3, 99));
    hrvHist.push(hrv);
    rhrHist.push(rhr);

    const criado = isoUtc(fimMs + 20 * MS_MIN);
    const cycle: WhoopCycle = {
      id: cicloId,
      user_id: USER_ID,
      created_at: isoUtc(inicioMs + 60 * MS_MIN),
      updated_at: isoUtc(
        proximo
          ? instantMs(proximo.day, proximo.wakeMin, proximo.tz) + 20 * MS_MIN
          : fimMs + 600 * MS_MIN,
      ),
      start: isoUtc(inicioMs),
      end: proximo
        ? isoUtc(
            instantMs(proximo.day, proximo.wakeMin, proximo.tz) -
              Math.round(proximo.tibMin * MS_MIN),
          )
        : null,
      timezone_offset: tzTexto,
      score_state: "SCORED",
      score: {
        strain: r1(t.cycleStrain),
        kilojoule: Math.round(t.kcal * 4.184 * 10) / 10,
        average_heart_rate: ruido.hr,
        max_heart_rate: t.workout ? t.workout.maxHr : 118,
        step_count: Math.round(t.steps * 0.93),
      },
    };

    const sleep: WhoopSleep = {
      id: ids.sleep,
      cycle_id: cicloId,
      user_id: USER_ID,
      created_at: criado,
      updated_at: criado,
      start: isoUtc(inicioMs),
      end: isoUtc(fimMs),
      timezone_offset: tzTexto,
      nap: false,
      score_state: "SCORED",
      score: {
        stage_summary: {
          total_in_bed_time_milli: tibMs,
          total_awake_time_milli: tibMs - sonoMs,
          total_no_data_time_milli: 0,
          total_light_sleep_time_milli: light,
          total_slow_wave_sleep_time_milli: sws,
          total_rem_sleep_time_milli: rem,
          sleep_cycle_count: Math.max(3, Math.round(sonoMin / 90)),
          disturbance_count: Math.max(0, Math.round(6 + 2 * ruido.cons)),
        },
        respiratory_rate: r2(t.resp + 0.1),
        sleep_performance_percentage: Math.round(
          clamp((sonoMin / 465) * 100 + ruido.cons, 40, 100),
        ),
        sleep_consistency_percentage: Math.round(clamp(80 + 6 * ruido.cons, 40, 100)),
        sleep_efficiency_percentage: eficiencia,
      },
    };

    const recoveryDoc: WhoopRecovery = {
      cycle_id: cicloId,
      sleep_id: ids.sleep,
      user_id: USER_ID,
      created_at: criado,
      updated_at: criado,
      score_state: "SCORED",
      score: {
        user_calibrating: false,
        recovery_score: recovery,
        resting_heart_rate: rhr,
        hrv_rmssd_milli: hrv,
        spo2_percentage: spo2,
        skin_temp_celsius: temp,
      },
    };

    const workouts: WhoopWorkout[] = [];
    if (t.workout) {
      const w = t.workout;
      const ini = instantMs(t.day, w.startMin, t.tz);
      workouts.push({
        id: ids.workout,
        user_id: USER_ID,
        created_at: isoUtc(ini + (w.durMin + 5) * MS_MIN),
        updated_at: isoUtc(ini + (w.durMin + 5) * MS_MIN),
        start: isoUtc(ini),
        end: isoUtc(ini + w.durMin * MS_MIN),
        timezone_offset: tzTexto,
        sport_name: w.sport,
        sport_id: w.sportId,
        score_state: "SCORED",
        score: {
          strain: w.strain,
          average_heart_rate: w.avgHr,
          max_heart_rate: w.maxHr,
          kilojoule: Math.round(w.durMin * 6 * 4.184 * 10) / 10,
          percent_recorded: 100,
        },
      });
    }

    out.push({ day: t.day, cycle, recovery: recoveryDoc, sleep, workouts });
  });
  return out;
}
