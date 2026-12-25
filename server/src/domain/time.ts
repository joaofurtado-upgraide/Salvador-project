// Datas "YYYY-MM-DD" e "hoje" em Europe/Lisbon. Único sítio com esta lógica (seed, jobs, leituras).

const MS_DIA = 86_400_000;

export function dayToMs(dia: string): number {
  return Date.parse(`${dia}T00:00:00Z`);
}

export function addDays(dia: string, n: number): string {
  return new Date(dayToMs(dia) + n * MS_DIA).toISOString().slice(0, 10);
}

/** Diferença a - b em dias (a e b em YYYY-MM-DD). */
export function diffDays(a: string, b: string): number {
  return Math.round((dayToMs(a) - dayToMs(b)) / MS_DIA);
}

/** Número de dias de `de` a `ate`, ambos incluídos (0 se `ate` < `de`). */
export function daysBetween(de: string, ate: string): number {
  return Math.max(0, diffDays(ate, de) + 1);
}

const fmt = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Europe/Lisbon",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

export function lisbonParts(now: Date): { day: string; minutos: number } {
  const p = Object.fromEntries(fmt.formatToParts(now).map((x) => [x.type, x.value]));
  return {
    day: `${p["year"]}-${p["month"]}-${p["day"]}`,
    minutos: Number(p["hour"]) * 60 + Number(p["minute"]),
  };
}

/** Instante (UTC) em que são `hora`:00 em Europe/Lisbon no dia `day` (trata a mudança de hora). */
export function lisbonInstant(day: string, hora: number): Date {
  const alvo = dayToMs(day) + hora * 3_600_000;
  let t = alvo;
  for (let i = 0; i < 2; i++) {
    const p = lisbonParts(new Date(t));
    t += alvo - (dayToMs(p.day) + p.minutos * 60_000);
  }
  return new Date(t);
}

/** Data de hoje em Europe/Lisbon (YYYY-MM-DD). */
export function lisbonDay(now: Date): string {
  return lisbonParts(now).day;
}

const DEVICE_TIME =
  /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.\d{1,9})?)?(Z|[+-]\d{2}:\d{2})$/;
const MAX_OFFSET_MIN = 14 * 60;

/**
 * Desvio UTC (em minutos) de um `X-Device-Time` (ISO 8601 com fuso). Só o desvio é usado: o
 * instante do relógio do iPhone não é de confiança (pode estar errado ou ser forjado), por isso o
 * instante vem sempre do servidor. Devolve null se o valor faltar ou for inválido.
 */
export function parseDeviceOffset(valor: string | undefined | null): number | null {
  if (!valor || valor.length > 64) return null;
  const m = DEVICE_TIME.exec(valor);
  if (!m) return null;
  const [, data, hh, mm, , tz] = m as unknown as [string, string, string, string, string, string];
  const ts = Date.parse(`${data}T${hh}:${mm}:00Z`);
  if (Number.isNaN(ts) || new Date(ts).toISOString().slice(0, 10) !== data) return null;
  if (Number(hh) > 23 || Number(mm) > 59) return null;
  if (tz === "Z") return 0;
  const th = Number(tz.slice(1, 3));
  const tm = Number(tz.slice(4, 6));
  if (tm > 59) return null;
  const min = th * 60 + tm;
  if (min > MAX_OFFSET_MIN) return null;
  return tz.startsWith("-") ? -min : min;
}

/**
 * Dia e minutos locais para o instante do servidor. Com desvio do dispositivo (ver
 * parseDeviceOffset) usa esse desvio; sem ele, Europe/Lisbon.
 */
export function localClock(now: Date, offsetMin: number | null): { day: string; minutos: number } {
  if (offsetMin === null) return lisbonParts(now);
  const d = new Date(now.getTime() + offsetMin * 60_000);
  return { day: d.toISOString().slice(0, 10), minutos: d.getUTCHours() * 60 + d.getUTCMinutes() };
}
