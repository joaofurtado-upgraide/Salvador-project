// Regra de fonte (QR9). Função pura: decide que valor e que fonte entram numa métrica diária.
// Scores de marca nunca se misturam; só medidas físicas comparáveis entram em média.

import { getMetric, type Brand, type DefaultSource } from "./metrics-catalog.js";

export type SourceUsed = Brand | "average";

export interface SourceValues {
  whoop?: number | null;
  oura?: number | null;
}

export interface SourceRuleResult {
  value: number | null;
  source_used: SourceUsed | null;
  divergent: boolean;
}

const LIMIAR_DIVERGENCIA = 0.25;
/** Métricas que são desvios face ao normal (perto de 0): a % da média não faz sentido. */
const LIMIAR_DESVIO_ABSOLUTO = 0.5;
const METRICAS_DESVIO: ReadonlySet<string> = new Set(["temperatura_desvio"]);

function valido(v: number | null | undefined): v is number {
  return typeof v === "number" && Number.isFinite(v);
}

function arredondar1(v: number): number {
  return Math.round(v * 10) / 10;
}

function divergem(metricKey: string, a: number, b: number): boolean {
  // Desvios: limiar absoluto em °C (a tolerância evita erros de vírgula flutuante no limiar exato).
  if (METRICAS_DESVIO.has(metricKey)) return Math.abs(a - b) > LIMIAR_DESVIO_ABSOLUTO + 1e-9;
  const media = (a + b) / 2;
  const diferenca = Math.abs(a - b);
  if (media === 0) return diferenca > 0;
  // A tolerância evita falsos positivos por erros de vírgula flutuante no limiar exato.
  return diferenca > LIMIAR_DIVERGENCIA * Math.abs(media) + 1e-9;
}

export function applySourceRule(
  metricKey: string,
  values: SourceValues,
  configuredSource?: DefaultSource,
): SourceRuleResult {
  const metric = getMetric(metricKey);
  if (!metric) throw new Error(`Métrica desconhecida: ${metricKey}`);

  const whoop = metric.sources.includes("whoop") && valido(values.whoop) ? values.whoop : null;
  const oura = metric.sources.includes("oura") && valido(values.oura) ? values.oura : null;

  // Scores de marca (e métricas de uma só marca): só a sua marca, sem média nem fonte configurada.
  if (metric.kind === "brand_score" || metric.sources.length === 1) {
    const marca = metric.sources[0] as Brand;
    const valor = marca === "whoop" ? whoop : oura;
    return valor === null
      ? { value: null, source_used: null, divergent: false }
      : { value: valor, source_used: marca, divergent: false };
  }

  const divergent = whoop !== null && oura !== null && divergem(metricKey, whoop, oura);
  const fonte = configuredSource ?? metric.default_source;

  if (whoop === null && oura === null) return { value: null, source_used: null, divergent: false };
  if (whoop === null) return { value: oura, source_used: "oura", divergent };
  if (oura === null) return { value: whoop, source_used: "whoop", divergent };

  if (fonte === "whoop") return { value: whoop, source_used: "whoop", divergent };
  if (fonte === "oura") return { value: oura, source_used: "oura", divergent };
  return { value: arredondar1((whoop + oura) / 2), source_used: "average", divergent };
}
