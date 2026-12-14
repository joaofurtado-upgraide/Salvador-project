// Aritmética de datas "YYYY-MM-DD" em UTC. Puro: sem relógio nem fuso do sistema.

const MS_DIA = 86_400_000;

function paraMs(dia: string): number {
  return Date.parse(`${dia}T00:00:00Z`);
}

export function addDays(dia: string, n: number): string {
  return new Date(paraMs(dia) + n * MS_DIA).toISOString().slice(0, 10);
}

/** 0 = domingo ... 6 = sábado. */
export function dayOfWeek(dia: string): number {
  return new Date(paraMs(dia)).getUTCDay();
}

function ultimoDomingo(ano: number, mes: number): string {
  const ultimo = new Date(Date.UTC(ano, mes + 1, 0));
  return new Date(ultimo.getTime() - ultimo.getUTCDay() * MS_DIA).toISOString().slice(0, 10);
}

/** Desvio de Europe/Lisbon face a UTC, em minutos (verão: último domingo de março a outubro). */
export function lisbonOffsetMinutes(dia: string): number {
  const ano = Number(dia.slice(0, 4));
  return dia >= ultimoDomingo(ano, 2) && dia < ultimoDomingo(ano, 9) ? 60 : 0;
}

export function offsetText(minutos: number): string {
  const sinal = minutos < 0 ? "-" : "+";
  const a = Math.abs(minutos);
  return `${sinal}${String(Math.floor(a / 60)).padStart(2, "0")}:${String(a % 60).padStart(2, "0")}`;
}

/** Instante UTC (ms) de uma hora local, em minutos desde a meia-noite local de `dia`. */
export function instantMs(dia: string, localMin: number, offsetMin: number): number {
  return paraMs(dia) + (localMin - offsetMin) * 60_000;
}

export function isoUtc(ms: number): string {
  return new Date(ms).toISOString();
}

/** ISO com o desvio local, como a Oura (por exemplo 2026-12-14T07:00:00+00:00). */
export function isoLocal(ms: number, offsetMin: number): string {
  return `${new Date(ms + offsetMin * 60_000).toISOString().slice(0, 19)}${offsetText(offsetMin)}`;
}

export function diffDays(a: string, b: string): number {
  return Math.round((paraMs(a) - paraMs(b)) / MS_DIA);
}
