// Vista Oura da verdade diária, no formato das respostas da API v2 (durações em segundos,
// HRV inteira, campo `day`). Os scores são de fórmulas próprias da Oura.

import { instantMs, isoLocal, isoUtc } from "./dates.js";
import type { Rng } from "./rng.js";
import type { DayTruth } from "./truth.js";

export interface OuraSleep {
  id: string;
  day: string;
  type: "long_sleep";
  bedtime_start: string;
  bedtime_end: string;
  total_sleep_duration: number;
  time_in_bed: number;
  awake_time: number;
  deep_sleep_duration: number;
  rem_sleep_duration: number;
  light_sleep_duration: number;
  efficiency: number;
  latency: number;
  average_hrv: number;
  lowest_heart_rate: number;
  average_heart_rate: number;
  average_breath: number;
}

export interface OuraDaily {
  id: string;
  day: string;
  timestamp: string;
}

export interface OuraDay {
  day: string;
  sleep: OuraSleep;
  daily_sleep: OuraDaily & { score: number };
  daily_readiness: OuraDaily & {
    score: number;
    temperature_deviation: number;
    temperature_trend_deviation: number;
  };
  daily_activity: OuraDaily & {
    score: number;
    steps: number;
    total_calories: number;
    active_calories: number;
  };
  daily_spo2: OuraDaily & {
    spo2_percentage: { average: number };
    breathing_disturbance_index: number;
  };
}

const r1 = (v: number) => Math.round(v * 10) / 10;
const r2 = (v: number) => Math.round(v * 100) / 100;
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const media = (xs: number[], por: number) =>
  xs.length >= 5 ? xs.reduce((a, b) => a + b, 0) / xs.length : por;

export function buildOura(rng: Rng, truth: DayTruth[]): OuraDay[] {
  const r = rng.fork("oura");
  const out: OuraDay[] = [];
  const hrvHist: number[] = [];
  const rhrHist: number[] = [];

  for (const t of truth) {
    const ruido = {
      hrv: r.normal(),
      rhr: r.normal(),
      temp: r.normal(),
      resp: r.normal(),
      spo2: r.normal(),
      score: r.normal(),
      deep: r.normal(),
      rem: r.normal(),
      lat: r.int(300, 1500),
      bdi: r.int(0, 4),
    };
    const ids = { s: r.uuid(), ds: r.uuid(), dr: r.uuid(), da: r.uuid(), sp: r.uuid() };
    if (t.missingOura) continue;

    const hoje = t.offset === 0;
    const sonoMin = t.sleepMin - t.sleepDiffMin / 2;
    const tibMin = t.tibMin - t.sleepDiffMin / 2;
    const fimMs = instantMs(t.day, t.wakeMin, t.tz);
    const sonoS = Math.round(sonoMin * 60);
    const tibS = Math.round(tibMin * 60);
    const deep = Math.round(sonoS * clamp(0.16 + 0.02 * ruido.deep, 0.08, 0.25));
    const rem = Math.round(sonoS * clamp(0.21 + 0.02 * ruido.rem, 0.12, 0.3));
    const light = sonoS - deep - rem;
    const hrv = Math.round(t.hrv - 3 + (hoje ? 0 : ruido.hrv));
    const rhr = Math.round(t.rhr - 1 + (hoje ? 0 : 0.5 * ruido.rhr));
    const efic = Math.round((sonoS / tibS) * 100);
    const tempDev = r2(t.tempDev + 0.07 * ruido.temp);

    const hrvMedia = media(hrvHist.slice(-30), 62);
    const rhrMedia = media(rhrHist.slice(-30), 51);
    hrvHist.push(hrv);
    rhrHist.push(rhr);

    const sonoScore = Math.round(
      clamp(30 + 0.12 * sonoMin + 0.8 * (efic - 85) + 3 * ruido.score, 45, 97),
    );
    const readiness = Math.round(
      clamp(
        80 +
          0.8 * (hrv - hrvMedia) -
          2 * (rhr - rhrMedia) -
          30 * Math.max(0, Math.abs(tempDev) - 0.3) +
          0.04 * (sonoMin - 420) +
          2 * ruido.score,
        40,
        96,
      ),
    );
    const atividade = Math.round(
      clamp(45 + t.steps / 330 + (t.train ? 8 : 0) + 2 * ruido.score, 40, 98),
    );

    const ts = isoUtc(fimMs + 10 * 60_000);
    out.push({
      day: t.day,
      sleep: {
        id: ids.s,
        day: t.day,
        type: "long_sleep",
        bedtime_start: isoLocal(fimMs - tibS * 1000, t.tz),
        bedtime_end: isoLocal(fimMs, t.tz),
        total_sleep_duration: sonoS,
        time_in_bed: tibS,
        awake_time: tibS - sonoS,
        deep_sleep_duration: deep,
        rem_sleep_duration: rem,
        light_sleep_duration: light,
        efficiency: efic,
        latency: ruido.lat,
        average_hrv: hrv,
        lowest_heart_rate: rhr,
        average_heart_rate: rhr + 5,
        average_breath: r1(t.resp - 0.2 + 0.1 * ruido.resp),
      },
      daily_sleep: { id: ids.ds, day: t.day, timestamp: ts, score: sonoScore },
      daily_readiness: {
        id: ids.dr,
        day: t.day,
        timestamp: ts,
        score: readiness,
        temperature_deviation: tempDev,
        temperature_trend_deviation: r2(tempDev * 0.6),
      },
      daily_activity: {
        id: ids.da,
        day: t.day,
        timestamp: ts,
        score: atividade,
        steps: t.steps,
        total_calories: Math.round(t.kcal * 0.93),
        active_calories: Math.round(t.kcal * 0.93 - 1750),
      },
      daily_spo2: {
        id: ids.sp,
        day: t.day,
        timestamp: ts,
        spo2_percentage: { average: r2(clamp(t.spo2 - 0.1 + 0.2 * ruido.spo2, 85, 100)) },
        breathing_disturbance_index: ruido.bdi,
      },
    });
  }
  return out;
}
