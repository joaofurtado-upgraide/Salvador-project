// Páginas do arquivo: um registo por marca, endpoint e semana, tal como a API as devolveria.

import { addDays } from "./dates.js";
import type { OuraDay } from "./oura.js";
import type { WhoopDay } from "./whoop.js";

export interface RawPage {
  key: string;
  source: "whoop" | "oura";
  endpoint: string;
  range_from: string;
  range_to: string;
  fetched_at: string;
  payload: unknown;
}

const WHOOP_ENDPOINTS = ["cycle", "recovery", "sleep", "workout"] as const;
const OURA_ENDPOINTS = [
  "sleep",
  "daily_sleep",
  "daily_readiness",
  "daily_activity",
  "daily_spo2",
] as const;

export function buildRawPages(days: string[], whoop: WhoopDay[], oura: OuraDay[]): RawPage[] {
  const pages: RawPage[] = [];
  const semanas = Math.ceil(days.length / 7);
  const ultimo = days[days.length - 1] as string;
  for (let s = 0; s < semanas; s++) {
    const dias = days.slice(s * 7, s * 7 + 7);
    const de = dias[0] as string;
    const ate = dias[dias.length - 1] as string;
    const common = {
      range_from: `${de}T00:00:00.000Z`,
      range_to: `${addDays(ate, 1)}T00:00:00.000Z`,
      fetched_at: ate === ultimo ? `${ate}T08:00:00.000Z` : `${addDays(ate, 1)}T08:00:00.000Z`,
    };
    const noIntervalo = (d: string) => d >= de && d <= ate;
    const w = whoop.filter((x) => noIntervalo(x.day));
    const o = oura.filter((x) => noIntervalo(x.day));
    const registos: Record<string, unknown[]> = {
      cycle: w.map((x) => x.cycle),
      recovery: w.map((x) => x.recovery),
      sleep: w.map((x) => x.sleep),
      workout: w.flatMap((x) => x.workouts),
    };
    for (const e of WHOOP_ENDPOINTS) {
      pages.push({
        key: `whoop:${e}:${s}`,
        source: "whoop",
        endpoint: e,
        ...common,
        payload: { records: registos[e], next_token: null },
      });
    }
    const dadosOura: Record<string, unknown[]> = {
      sleep: o.map((x) => x.sleep),
      daily_sleep: o.map((x) => x.daily_sleep),
      daily_readiness: o.map((x) => x.daily_readiness),
      daily_activity: o.map((x) => x.daily_activity),
      daily_spo2: o.map((x) => x.daily_spo2),
    };
    for (const e of OURA_ENDPOINTS) {
      pages.push({
        key: `oura:${e}:${s}`,
        source: "oura",
        endpoint: e,
        ...common,
        payload: { data: dadosOura[e], next_token: null },
      });
    }
  }
  return pages;
}
