// Catálogo das métricas diárias (ADR 0004, "Modelo comum: mapeamento das métricas").

export type Brand = "whoop" | "oura";
export type MetricKind = "physical" | "brand_score";
export type DefaultSource = "average" | Brand;

export interface MetricDef {
  key: string;
  name_pt: string;
  unit: string;
  kind: MetricKind;
  sources: readonly Brand[];
  default_source: DefaultSource;
  today_card: boolean;
  /** Já é um desvio face ao normal (perto de 0): a variação em % não faz sentido, usa-se a diferença. */
  deviation?: boolean;
  /** Nota para o Claude (por exemplo, mostrar por marca). */
  note_pt?: string;
}

const AMBAS: readonly Brand[] = ["whoop", "oura"];
const SO_WHOOP: readonly Brand[] = ["whoop"];

function fisica(
  key: string,
  name_pt: string,
  unit: string,
  extra: Partial<Omit<MetricDef, "key" | "name_pt" | "unit" | "kind">> = {},
): MetricDef {
  return {
    key,
    name_pt,
    unit,
    kind: "physical",
    sources: AMBAS,
    default_source: "average",
    today_card: false,
    ...extra,
  };
}

function score(
  key: string,
  name_pt: string,
  unit: string,
  marca: Brand,
  extra: Partial<Pick<MetricDef, "today_card">> = {},
): MetricDef {
  return {
    key,
    name_pt,
    unit,
    kind: "brand_score",
    sources: [marca],
    default_source: marca,
    today_card: false,
    ...extra,
  };
}

const POR_MARCA = "As fases do sono dependem do algoritmo de cada marca: mostrar por marca.";

export const METRICS_CATALOG: readonly MetricDef[] = [
  fisica("hrv", "Variabilidade da frequência cardíaca (HRV)", "ms", { today_card: true }),
  fisica("fc_repouso", "Frequência cardíaca em repouso", "bpm", { today_card: true }),
  fisica("sono_duracao", "Duração do sono", "min", { today_card: true }),
  fisica("sono_tempo_na_cama", "Tempo na cama", "min"),
  fisica("sono_profundo", "Sono profundo", "min", {
    default_source: "whoop",
    note_pt: POR_MARCA,
  }),
  fisica("sono_rem", "Sono REM", "min", { default_source: "whoop", note_pt: POR_MARCA }),
  fisica("sono_leve", "Sono leve", "min", { default_source: "whoop", note_pt: POR_MARCA }),
  fisica("sono_eficiencia", "Eficiência do sono", "%"),
  fisica("freq_respiratoria", "Frequência respiratória", "respirações/min"),
  fisica("spo2", "Saturação de oxigénio (SpO2)", "%"),
  fisica("temperatura_desvio", "Desvio da temperatura", "°C face ao normal", { deviation: true }),
  fisica("temperatura_pele_whoop", "Temperatura da pele (Whoop)", "°C", {
    sources: SO_WHOOP,
    default_source: "whoop",
  }),
  fisica("passos", "Passos", "passos", { default_source: "oura" }),
  fisica("energia_total", "Energia total", "kcal", {
    default_source: "whoop",
    note_pt: "Estimativas de algoritmo: mostrar por marca.",
  }),
  score("whoop_recovery", "Recovery (Whoop)", "%", "whoop", { today_card: true }),
  score("whoop_strain", "Strain (Whoop)", "0-21", "whoop"),
  score("whoop_sleep_performance", "Desempenho do sono (Whoop)", "%", "whoop"),
  score("oura_readiness", "Readiness (Oura)", "0-100", "oura"),
  score("oura_sleep_score", "Pontuação do sono (Oura)", "0-100", "oura"),
  score("oura_activity_score", "Pontuação de atividade (Oura)", "0-100", "oura"),
];

const POR_CHAVE: ReadonlyMap<string, MetricDef> = new Map(METRICS_CATALOG.map((m) => [m.key, m]));

export function getMetric(key: string): MetricDef | undefined {
  return POR_CHAVE.get(key);
}
