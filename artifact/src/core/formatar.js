// Formatação em PT-PT. Os números chegam calculados do servidor: aqui só se apresentam.

const MENOS = "−";
const NBSP = "\u00a0";

const formatos = new Map();
function formato(casas) {
  if (!formatos.has(casas)) {
    formatos.set(
      casas,
      new Intl.NumberFormat("pt-PT", {
        minimumFractionDigits: 0,
        maximumFractionDigits: casas,
        useGrouping: "always",
      }),
    );
  }
  return formatos.get(casas);
}

/** Número com vírgula decimal e no máximo `casas` casas. */
export function numero(valor, casas = 1) {
  if (valor === null || valor === undefined || Number.isNaN(valor)) return "—";
  return formato(casas).format(valor).replace("-", MENOS);
}

/** Número com sinal explícito (+/−). */
export function numeroComSinal(valor, casas = 1) {
  if (valor === null || valor === undefined) return "—";
  const t = numero(Math.abs(valor), casas);
  if (valor > 0 && t !== "0") return `+${t}`;
  if (valor < 0 && t !== "0") return `${MENOS}${t}`;
  return t;
}

/** Minutos como "7 h 12 min". */
export function duracao(minutos) {
  if (minutos === null || minutos === undefined) return "—";
  const total = Math.round(minutos);
  const h = Math.floor(total / 60);
  const m = total % 60;
  if (h === 0) return `${m}${NBSP}min`;
  return `${h}${NBSP}h${NBSP}${String(m).padStart(2, "0")}${NBSP}min`;
}

/**
 * Valor com unidade, como se lê em voz alta. `chave` distingue os casos especiais
 * (a duração do sono vem em minutos; o desvio de temperatura leva sinal).
 */
export function valorComUnidade(valor, unit, chave) {
  if (valor === null || valor === undefined) return "—";
  if (chave === "sono_duracao" || unit === "min") return duracao(valor);
  if (chave === "temperatura_desvio") return `${numeroComSinal(valor, 2)}${NBSP}°C`;
  if (unit === "%") return `${numero(valor, 1)}${NBSP}%`;
  if (unit === "0-100" || unit === "0-21" || !unit) return numero(valor, 0);
  const casas = unit === "passos" || unit === "bpm" || unit === "ms" ? 0 : 1;
  return `${numero(valor, casas)}${NBSP}${unit}`;
}

/** Variação % face à média dos 30 dias: texto, direção ("cima", "baixo", "igual") e seta. */
export function variacao(pct) {
  if (pct === null || pct === undefined) {
    return { texto: "sem comparação", direcao: null, seta: "" };
  }
  const t = numero(Math.abs(pct), 1);
  if (pct > 0 && t !== "0") return { texto: `+${t}${NBSP}%`, direcao: "cima", seta: "▲" };
  if (pct < 0 && t !== "0") return { texto: `${MENOS}${t}${NBSP}%`, direcao: "baixo", seta: "▼" };
  return { texto: `0${NBSP}%`, direcao: "igual", seta: "■" };
}

/**
 * Variação absoluta (valor - média) para métricas sem variação em % (os desvios, como a
 * temperatura): texto com sinal e unidade, direção e seta.
 */
export function variacaoDelta(delta, unit, chave) {
  if (delta === null || delta === undefined) {
    return { texto: "sem comparação", direcao: null, seta: "" };
  }
  const casas = chave === "temperatura_desvio" ? 2 : 1;
  const un = chave === "temperatura_desvio" ? "°C" : unit === "%" ? "%" : unit;
  const t = numero(Math.abs(delta), casas);
  const texto = `${numeroComSinal(delta, casas)}${un ? `${NBSP}${un}` : ""}`;
  if (delta > 0 && t !== "0") return { texto, direcao: "cima", seta: "▲" };
  if (delta < 0 && t !== "0") return { texto, direcao: "baixo", seta: "▼" };
  return { texto, direcao: "igual", seta: "■" };
}

/** Origem do valor de uma métrica. */
export function origemRotulo(source) {
  if (source === "whoop") return "Whoop";
  if (source === "oura") return "Oura";
  if (source === "average") return "média Whoop e Oura";
  return "";
}

/** Valor de um marcador: o número (com unidade) ou o texto, se não for numérico. */
export function valorMarcador(l) {
  if (l.value === null || l.value === undefined) return l.value_text ?? "—";
  return `${numero(l.value, 2)}${l.unit ? NBSP + l.unit : ""}`;
}

/** Referência do laboratório, tal como veio (sem inventar alvos). */
export function referenciaTexto(l) {
  if (l.ref_text) return l.ref_text.replace(/\s*-\s*/, `${NBSP}–${NBSP}`);
  if (
    l.ref_low !== null &&
    l.ref_low !== undefined &&
    l.ref_high !== null &&
    l.ref_high !== undefined
  )
    return `${numero(l.ref_low, 2)}${NBSP}–${NBSP}${numero(l.ref_high, 2)}`;
  return "";
}

export function bytesLegiveis(n) {
  if (n >= 1024 * 1024) return `${numero(n / (1024 * 1024), 1)}${NBSP}MiB`;
  if (n >= 1024) return `${numero(n / 1024, 0)}${NBSP}KiB`;
  return `${n}${NBSP}B`;
}

export function plural(n, singular, pluralTexto) {
  return n === 1 ? singular : pluralTexto;
}
