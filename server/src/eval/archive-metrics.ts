// Métricas da avaliação do arquivo: funções puras sobre ordens de ids (corpus), sem base de dados.

export interface Ranking {
  expected: readonly string[];
  /** Ids devolvidos pela pesquisa, do primeiro para o último. */
  ranked: readonly string[];
}

export interface Metrics {
  /** Média de: algum documento esperado está em 1.º lugar. */
  hit_at_1: number;
  recall_at_1: number;
  recall_at_5: number;
  recall_at_10: number;
  mrr: number;
  /** Fração das perguntas sem resposta em que a pesquisa devolveu algo (falsos positivos). */
  no_answer_false_positive_rate: number;
}

export const roundMetric = (x: number): number => Math.round(x * 10_000) / 10_000;

/** Fração dos documentos esperados que estão nos primeiros k resultados. */
export function recallAtK(
  expected: readonly string[],
  ranked: readonly string[],
  k: number,
): number {
  if (expected.length === 0) return 0;
  const top = new Set(ranked.slice(0, k));
  return expected.filter((id) => top.has(id)).length / expected.length;
}

/** 1 / posição do primeiro resultado relevante (0 se nenhum). */
export function reciprocalRank(expected: readonly string[], ranked: readonly string[]): number {
  const alvo = new Set(expected);
  const i = ranked.findIndex((id) => alvo.has(id));
  return i < 0 ? 0 : 1 / (i + 1);
}

const media = (xs: number[]): number =>
  xs.length === 0 ? 0 : xs.reduce((a, b) => a + b, 0) / xs.length;

/** Recall e MRR sobre as perguntas com resposta; taxa de "devolveu algo" nas sem resposta. */
export function summarizeRankings(rankings: readonly Ranking[]): Metrics {
  const com = rankings.filter((r) => r.expected.length > 0);
  const sem = rankings.filter((r) => r.expected.length === 0);
  return {
    hit_at_1: roundMetric(media(com.map((r) => (r.expected.includes(r.ranked[0] ?? "") ? 1 : 0)))),
    recall_at_1: roundMetric(media(com.map((r) => recallAtK(r.expected, r.ranked, 1)))),
    recall_at_5: roundMetric(media(com.map((r) => recallAtK(r.expected, r.ranked, 5)))),
    recall_at_10: roundMetric(media(com.map((r) => recallAtK(r.expected, r.ranked, 10)))),
    mrr: roundMetric(media(com.map((r) => reciprocalRank(r.expected, r.ranked)))),
    no_answer_false_positive_rate: roundMetric(
      media(sem.map((r) => (r.ranked.length > 0 ? 1 : 0))),
    ),
  };
}
