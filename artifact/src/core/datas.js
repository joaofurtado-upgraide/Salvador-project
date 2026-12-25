// Datas "só dia" (YYYY-MM-DD). Nunca `toISOString()` nem `new Date("YYYY-MM-DD")` para o dia de
// hoje: o dia é o local do dispositivo; as contas fazem-se em UTC para não saltarem com a hora de verão.

const DIA_MS = 86_400_000;
const MESES_CURTOS = [
  "jan",
  "fev",
  "mar",
  "abr",
  "mai",
  "jun",
  "jul",
  "ago",
  "set",
  "out",
  "nov",
  "dez",
];
const MESES = [
  "janeiro",
  "fevereiro",
  "março",
  "abril",
  "maio",
  "junho",
  "julho",
  "agosto",
  "setembro",
  "outubro",
  "novembro",
  "dezembro",
];
const SEMANA = [
  "domingo",
  "segunda-feira",
  "terça-feira",
  "quarta-feira",
  "quinta-feira",
  "sexta-feira",
  "sábado",
];
const SEMANA_CURTA = ["dom", "seg", "ter", "qua", "qui", "sex", "sáb"];

const pad = (n) => String(n).padStart(2, "0");

function emMs(dia) {
  const [a, m, d] = dia.split("-").map(Number);
  return Date.UTC(a, m - 1, d);
}

function deMs(ms) {
  const x = new Date(ms);
  return `${x.getUTCFullYear()}-${pad(x.getUTCMonth() + 1)}-${pad(x.getUTCDate())}`;
}

/** O dia de hoje no relógio do dispositivo. */
export function hojeLocal(agora = new Date()) {
  return `${agora.getFullYear()}-${pad(agora.getMonth() + 1)}-${pad(agora.getDate())}`;
}

export function somarDias(dia, n) {
  return deMs(emMs(dia) + n * DIA_MS);
}

/** Dias entre `a` e `b` (a − b). */
export function diferencaDias(a, b) {
  return Math.round((emMs(a) - emMs(b)) / DIA_MS);
}

/** "14 dez" (com o ano se for outro: "14 dez 2025"). */
export function diaCurto(dia, hoje) {
  const [a, m, d] = dia.split("-").map(Number);
  const base = `${d} ${MESES_CURTOS[m - 1]}`;
  return hoje && Number(hoje.slice(0, 4)) !== a ? `${base} ${a}` : base;
}

/** "segunda-feira, 14 de dezembro". */
export function diaLongo(dia) {
  const [, m, d] = dia.split("-").map(Number);
  return `${SEMANA[new Date(emMs(dia)).getUTCDay()]}, ${d} de ${MESES[m - 1]}`;
}

/** "seg" a "dom". */
export function diaDaSemanaCurto(dia) {
  return SEMANA_CURTA[new Date(emMs(dia)).getUTCDay()];
}

/** "hoje", "ontem" ou "14 dez". */
export function rotuloDia(dia, hoje) {
  const d = diferencaDias(hoje, dia);
  if (d === 0) return "hoje";
  if (d === 1) return "ontem";
  return diaCurto(dia, hoje);
}

/** Hora local HH:MM de um instante (epoch ms). */
export function horaLocal(epochMs) {
  const x = new Date(epochMs);
  return `${pad(x.getHours())}:${pad(x.getMinutes())}`;
}
