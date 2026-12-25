import { describe, expect, it } from "vitest";
import {
  recallAtK,
  reciprocalRank,
  roundMetric,
  summarizeRankings,
} from "../../src/eval/archive-metrics.js";

describe("recallAtK", () => {
  const casos: [string, string[], string[], number, number][] = [
    ["acerta ao 1.º", ["a"], ["a", "b"], 1, 1],
    ["falha ao 1.º, acerta ao 2.º", ["a"], ["b", "a"], 1, 0],
    ["metade dos esperados no top k", ["a", "b"], ["a", "x", "y"], 3, 0.5],
    ["todos os esperados", ["a", "b"], ["b", "x", "a"], 3, 1],
    ["fora do top k", ["a"], ["x", "y", "a"], 2, 0],
    ["lista vazia", ["a"], [], 5, 0],
    ["k maior do que a lista", ["a"], ["a"], 10, 1],
  ];
  it.each(casos)("%s", (_nome, esperados, ordem, k, valor) => {
    expect(recallAtK(esperados, ordem, k)).toBe(valor);
  });
});

describe("reciprocalRank", () => {
  const casos: [string, string[], string[], number][] = [
    ["1.º lugar", ["a"], ["a", "b"], 1],
    ["2.º lugar", ["a"], ["b", "a"], 0.5],
    ["o primeiro relevante conta", ["a", "c"], ["x", "c", "a"], 0.5],
    ["nenhum relevante", ["a"], ["x", "y"], 0],
    ["lista vazia", ["a"], [], 0],
  ];
  it.each(casos)("%s", (_nome, esperados, ordem, valor) => {
    expect(reciprocalRank(esperados, ordem)).toBe(valor);
  });
});

describe("roundMetric", () => {
  it("arredonda a 4 casas decimais", () => {
    expect(roundMetric(1 / 3)).toBe(0.3333);
    expect(roundMetric(2 / 3)).toBe(0.6667);
    expect(roundMetric(1)).toBe(1);
  });
});

describe("summarizeRankings", () => {
  it("médias sobre as perguntas com resposta e taxa nas sem resposta", () => {
    const r = summarizeRankings([
      { expected: ["a"], ranked: ["a"] },
      { expected: ["b"], ranked: ["x", "b"] },
      { expected: ["c", "d"], ranked: ["c", "y", "z", "w", "v", "d"] },
      { expected: ["e"], ranked: [] },
      { expected: [], ranked: ["q"] },
      { expected: [], ranked: [] },
    ]);
    expect(r).toEqual({
      hit_at_1: 0.5,
      recall_at_1: 0.375,
      recall_at_5: 0.625,
      recall_at_10: 0.75,
      mrr: 0.625,
      no_answer_false_positive_rate: 0.5,
    });
  });

  it("sem perguntas de um dos tipos, a métrica é 0", () => {
    expect(summarizeRankings([{ expected: [], ranked: [] }])).toEqual({
      hit_at_1: 0,
      recall_at_1: 0,
      recall_at_5: 0,
      recall_at_10: 0,
      mrr: 0,
      no_answer_false_positive_rate: 0,
    });
    expect(
      summarizeRankings([{ expected: ["a"], ranked: ["a"] }]).no_answer_false_positive_rate,
    ).toBe(0);
  });
});
