// Verdade fisiológica diária: a mesma "história" de que as duas marcas tiram a sua vista.
// Cada valor tem inércia (AR(1)), ritmo semanal e ruído pequeno. Os acontecimentos do guião
// (ADR 0004, "Dados fictícios") estão em posições fixas, relativas à âncora ("hoje" = 0).

import { addDays, dayOfWeek, lisbonOffsetMinutes } from "./dates.js";
import type { Rng } from "./rng.js";

/** Posições do guião, em dias face à âncora. */
export const SCRIPT = {
  /** Constipação de 4 dias, há cerca de 6 semanas. */
  cold: [-45, -44, -43, -42],
  /** Viagem a Londres de 3 dias. */
  travel: [-27, -26, -25],
  /** Noites de jantar tardio. */
  lateDinner: [-20, -12, -6],
  /** Anel a carregar (Oura) e pulseira esquecida (Whoop). */
  missingOura: [-52, -9],
  missingWhoop: [-33],
  /** Dia sem nenhuma das marcas. */
  missingBoth: [-61],
  /** HRV (média das duas marcas) nos últimos 4 dias, a coincidir com a mudança do magnésio. */
  hrvLastDays: { "-3": 66, "-2": 63, "-1": 60, "0": 58 } as Record<string, number>,
  todaySleepMin: 432,
  todayRhr: 52,
  todayRecovery: 64,
} as const;

export interface DayTruth {
  day: string;
  offset: number;
  dow: number;
  /** Desvio de Lisboa face a UTC, em minutos. */
  tz: number;
  /** Hora de acordar, em minutos desde a meia-noite local de `day`. */
  wakeMin: number;
  tibMin: number;
  sleepMin: number;
  /** Diferença entre a duração do sono das duas marcas (5 a 20 min). */
  sleepDiffMin: number;
  hrv: number;
  rhr: number;
  tempDev: number;
  resp: number;
  spo2: number;
  steps: number;
  kcal: number;
  train: boolean;
  workout: {
    startMin: number;
    durMin: number;
    sport: string;
    sportId: number;
    strain: number;
    avgHr: number;
    maxHr: number;
  } | null;
  cycleStrain: number;
  cold: boolean;
  travel: boolean;
  lateDinner: boolean;
  missingWhoop: boolean;
  missingOura: boolean;
  /** Só o dia de hoje: o Recovery do guião. */
  recoveryTarget: number | null;
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

const DESPORTOS: readonly [string, number][] = [
  ["Running", 0],
  ["Cycling", 1],
  ["Weightlifting", 45],
  ["Swimming", 33],
];

export function buildTruth(rng: Rng, anchor: string, days: number): DayTruth[] {
  const r = rng.fork("truth");
  const out: DayTruth[] = [];
  let hrvEst = 0;
  let sleepEst = 0;
  let rhrEst = 0;
  let tempEst = 0;
  let strainAnterior = 7;

  for (let k = 0; k < days; k++) {
    const offset = k - (days - 1);
    const day = addDays(anchor, offset);
    const dow = dayOfWeek(day);
    const fimDeSemana = dow === 0 || dow === 6;
    const cold = (SCRIPT.cold as readonly number[]).includes(offset);
    const travel = (SCRIPT.travel as readonly number[]).includes(offset);
    const lateDinner = (SCRIPT.lateDinner as readonly number[]).includes(offset);
    const hoje = offset === 0;

    sleepEst = 0.5 * sleepEst + 20 * r.normal();
    hrvEst = 0.55 * hrvEst + 3.3 * r.normal();
    rhrEst = 0.5 * rhrEst + 0.9 * r.normal();
    tempEst = 0.4 * tempEst + 0.08 * r.normal();

    let sleepMin = 416 + (fimDeSemana ? 30 : 0) + sleepEst;
    if (travel) sleepMin -= 70 + r.range(0, 20);
    if (lateDinner) sleepMin -= 45;
    if (cold) sleepMin += 15;
    sleepMin = hoje ? SCRIPT.todaySleepMin : Math.round(clamp(sleepMin, 300, 540));

    let efic = clamp(0.89 + 0.02 * r.normal(), 0.82, 0.95);
    if (lateDinner) efic -= 0.03;
    const tibMin = Math.round(sleepMin / efic);
    const wakeMin = 420 + (fimDeSemana ? 60 : 0) + Math.round(18 * r.normal());

    let hrv = 65.5 + hrvEst - 0.45 * (strainAnterior - 9) + 0.02 * (sleepMin - 420);
    if (cold) hrv *= 0.75;
    if (lateDinner) hrv *= 0.9;
    if (travel) hrv *= 0.93;
    // Dias âncora do guião (SCRIPT): valores impostos de propósito, não ruído do gerador.
    const alvoHrv = SCRIPT.hrvLastDays[String(offset)];
    if (alvoHrv !== undefined) hrv = alvoHrv - 0.5 + (hoje ? 0 : 0.6 * r.normal());
    hrv = clamp(hrv, 25, 110);

    let rhr = 52 + rhrEst + 0.15 * (strainAnterior - 9);
    if (cold) rhr += 6;
    if (lateDinner) rhr += 2;
    if (travel) rhr += 1.5;
    // Guião: no dia de hoje a FC de repouso é fixa (cenário de demonstração).
    if (hoje) rhr = SCRIPT.todayRhr;

    let tempDev = tempEst;
    if (cold) tempDev = 0.6 + 0.06 * r.normal();
    if (lateDinner) tempDev += 0.1;
    tempDev = clamp(tempDev, -1.2, 1.2);

    const train = !cold && !travel && dow !== 0 && dow !== 4 && r.chance(0.9);
    const [sport, sportId] = r.chance(0.35)
      ? (DESPORTOS[0] as [string, number])
      : (DESPORTOS[r.int(0, DESPORTOS.length - 1)] as [string, number]);
    const durMin = r.int(40, 80);
    const workStrain = Math.round((8 + r.range(0, 7.5)) * 10) / 10;
    const workout = train
      ? {
          startMin: 17 * 60 + 30 + r.int(-40, 40),
          durMin,
          sport,
          sportId,
          strain: workStrain,
          avgHr: r.int(118, 148),
          maxHr: r.int(150, 176),
        }
      : null;
    const cycleStrain = workout
      ? Math.min(16, Math.round((workout.strain + 0.4 + r.range(0, 0.5)) * 10) / 10)
      : Math.round(r.range(cold ? 2.5 : 3.5, cold ? 5 : 7.5) * 10) / 10;

    let steps = (train ? 9500 : 6500) + (fimDeSemana ? 800 : 0) + 1800 * r.normal();
    if (travel) steps += 3500;
    steps = Math.round(clamp(steps, 1500, 24000));
    const kcal = Math.round(
      2100 + steps * 0.05 + (workout ? workout.durMin * 6 : 0) + 70 * r.normal(),
    );

    out.push({
      day,
      offset,
      dow,
      tz: lisbonOffsetMinutes(day),
      wakeMin,
      tibMin,
      sleepMin,
      sleepDiffMin: Math.round(r.range(5, 20) * 10) / 10,
      hrv,
      rhr,
      tempDev,
      resp: 14.6 + 0.3 * r.normal() + (cold ? 0.8 : 0),
      spo2: clamp(96.6 + 0.5 * r.normal() - (cold ? 1.2 : 0), 90, 99),
      steps,
      kcal,
      train,
      workout,
      cycleStrain,
      cold,
      travel,
      lateDinner,
      missingWhoop:
        (SCRIPT.missingWhoop as readonly number[]).includes(offset) ||
        (SCRIPT.missingBoth as readonly number[]).includes(offset),
      missingOura:
        (SCRIPT.missingOura as readonly number[]).includes(offset) ||
        (SCRIPT.missingBoth as readonly number[]).includes(offset),
      recoveryTarget: hoje ? SCRIPT.todayRecovery : null,
    });
    strainAnterior = cycleStrain;
  }
  return out;
}
