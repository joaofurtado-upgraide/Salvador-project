// Catálogo das métricas diárias (chaves de list_metrics). Os nomes vêm também das respostas;
// esta lista serve para escolher a métrica antes de a resposta chegar.
// Scores de marca (Recovery, Readiness) ficam separados e nunca se misturam.

export const METRICAS = [
  {
    key: "whoop_recovery",
    curto: "Recovery",
    nome: "Recovery (Whoop)",
    unit: "%",
    kind: "brand_score",
  },
  {
    key: "oura_readiness",
    curto: "Readiness",
    nome: "Readiness (Oura)",
    unit: "0-100",
    kind: "brand_score",
  },
  { key: "sono_duracao", curto: "Sono", nome: "Duração do sono", unit: "min", kind: "physical" },
  {
    key: "sono_eficiencia",
    curto: "Eficiência",
    nome: "Eficiência do sono",
    unit: "%",
    kind: "physical",
  },
  {
    key: "hrv",
    curto: "HRV",
    nome: "Variabilidade da frequência cardíaca (HRV)",
    unit: "ms",
    kind: "physical",
  },
  {
    key: "fc_repouso",
    curto: "FC repouso",
    nome: "Frequência cardíaca em repouso",
    unit: "bpm",
    kind: "physical",
  },
  { key: "passos", curto: "Passos", nome: "Passos", unit: "passos", kind: "physical" },
  {
    key: "temperatura_desvio",
    curto: "Temperatura",
    nome: "Desvio da temperatura",
    unit: "°C face ao normal",
    kind: "physical",
  },
];

export function metricaPorChave(key) {
  return METRICAS.find((m) => m.key === key) ?? null;
}
