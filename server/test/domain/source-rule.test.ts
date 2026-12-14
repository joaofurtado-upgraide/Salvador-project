import { describe, expect, it } from "vitest";
import { METRICS_CATALOG, getMetric } from "../../src/domain/metrics-catalog.js";
import { applySourceRule } from "../../src/domain/source-rule.js";

describe("catálogo de métricas", () => {
  it("tem as 20 métricas do ADR 0004 e os cartões de Hoje", () => {
    expect(METRICS_CATALOG).toHaveLength(20);
    const cartoes = METRICS_CATALOG.filter((m) => m.today_card).map((m) => m.key);
    expect(cartoes.sort()).toEqual(["fc_repouso", "hrv", "sono_duracao", "whoop_recovery"]);
  });
  it("defaults de fonte", () => {
    expect(getMetric("passos")?.default_source).toBe("oura");
    expect(getMetric("energia_total")?.default_source).toBe("whoop");
    expect(getMetric("sono_rem")?.default_source).toBe("whoop");
    expect(getMetric("hrv")?.default_source).toBe("average");
    expect(getMetric("oura_readiness")?.default_source).toBe("oura");
  });
});

describe("applySourceRule: scores de marca", () => {
  it("usa só a sua marca e ignora a outra", () => {
    expect(applySourceRule("whoop_recovery", { whoop: 72, oura: 90 })).toEqual({
      value: 72,
      source_used: "whoop",
      divergent: false,
    });
    expect(applySourceRule("oura_readiness", { whoop: 10, oura: 80 })).toEqual({
      value: 80,
      source_used: "oura",
      divergent: false,
    });
  });
  it("sem valor da sua marca devolve null, nunca o da outra", () => {
    expect(applySourceRule("whoop_strain", { oura: 50 })).toEqual({
      value: null,
      source_used: null,
      divergent: false,
    });
  });
  it("ignora a fonte configurada", () => {
    expect(applySourceRule("oura_sleep_score", { whoop: 1, oura: 85 }, "whoop").value).toBe(85);
    expect(applySourceRule("oura_sleep_score", { whoop: 1, oura: 85 }, "average").value).toBe(85);
  });
});

describe("applySourceRule: físicas com média", () => {
  it("média das duas, com 1 casa decimal", () => {
    expect(applySourceRule("hrv", { whoop: 70, oura: 63 })).toEqual({
      value: 66.5,
      source_used: "average",
      divergent: false,
    });
    expect(applySourceRule("hrv", { whoop: 70, oura: 63.3 }).value).toBe(66.7);
  });
  it("só uma marca: usa essa", () => {
    expect(applySourceRule("hrv", { whoop: null, oura: 60 })).toEqual({
      value: 60,
      source_used: "oura",
      divergent: false,
    });
    expect(applySourceRule("hrv", { whoop: 60 }).source_used).toBe("whoop");
  });
  it("nenhuma marca: null", () => {
    expect(applySourceRule("hrv", {})).toEqual({
      value: null,
      source_used: null,
      divergent: false,
    });
    expect(applySourceRule("hrv", { whoop: null, oura: null }).value).toBeNull();
  });
  it("zero é um valor válido", () => {
    expect(applySourceRule("hrv", { whoop: 0, oura: 10 }).value).toBe(5);
  });
});

describe("applySourceRule: fonte configurada e por omissão", () => {
  it("fonte configurada vence", () => {
    expect(applySourceRule("hrv", { whoop: 70, oura: 60 }, "oura")).toMatchObject({
      value: 60,
      source_used: "oura",
    });
    expect(applySourceRule("hrv", { whoop: 70, oura: 66 }, "whoop")).toMatchObject({
      value: 70,
      source_used: "whoop",
    });
  });
  it("se a configurada faltar, usa a outra e regista a real", () => {
    expect(applySourceRule("hrv", { whoop: 70 }, "oura")).toMatchObject({
      value: 70,
      source_used: "whoop",
    });
    expect(applySourceRule("hrv", { oura: 61 }, "whoop")).toMatchObject({
      value: 61,
      source_used: "oura",
    });
  });
  it("fonte configurada 'average' calcula a média mesmo onde o default é outro", () => {
    expect(applySourceRule("passos", { whoop: 8000, oura: 9000 }, "average")).toMatchObject({
      value: 8500,
      source_used: "average",
    });
  });
  it("passos: Oura por omissão; energia e sono profundo: Whoop", () => {
    expect(applySourceRule("passos", { whoop: 8000, oura: 9000 })).toMatchObject({
      value: 9000,
      source_used: "oura",
    });
    expect(applySourceRule("energia_total", { whoop: 2500, oura: 2600 })).toMatchObject({
      value: 2500,
      source_used: "whoop",
    });
    expect(applySourceRule("sono_profundo", { whoop: 80, oura: 70 })).toMatchObject({
      value: 80,
      source_used: "whoop",
    });
  });
  it("passos sem Oura cai para a Whoop", () => {
    expect(applySourceRule("passos", { whoop: 8000 })).toMatchObject({
      value: 8000,
      source_used: "whoop",
    });
  });
});

describe("applySourceRule: temperatura", () => {
  it("temperatura_pele_whoop é só Whoop", () => {
    expect(applySourceRule("temperatura_pele_whoop", { whoop: 34.1, oura: 0.2 })).toEqual({
      value: 34.1,
      source_used: "whoop",
      divergent: false,
    });
    expect(applySourceRule("temperatura_pele_whoop", { oura: 0.2 }).value).toBeNull();
  });
  it("temperatura_desvio faz média de desvios", () => {
    expect(applySourceRule("temperatura_desvio", { whoop: 0.2, oura: -0.4 })).toMatchObject({
      value: -0.1,
      source_used: "average",
    });
  });
});

describe("applySourceRule: divergência", () => {
  it("divergente quando difere mais de 25 % da média", () => {
    // média 80, diferença 40 = 50 %
    expect(applySourceRule("hrv", { whoop: 100, oura: 60 }).divergent).toBe(true);
  });
  it("não divergente abaixo ou no limiar", () => {
    // média 100, diferença 25 = 25 % exatos
    expect(applySourceRule("hrv", { whoop: 112.5, oura: 87.5 }).divergent).toBe(false);
    expect(applySourceRule("hrv", { whoop: 70, oura: 66 }).divergent).toBe(false);
  });
  it("só se calcula com as duas e em físicas", () => {
    expect(applySourceRule("hrv", { whoop: 100 }).divergent).toBe(false);
    expect(applySourceRule("whoop_recovery", { whoop: 100, oura: 1 }).divergent).toBe(false);
  });
  it("assinala mesmo com fonte configurada", () => {
    expect(applySourceRule("hrv", { whoop: 100, oura: 60 }, "whoop")).toMatchObject({
      value: 100,
      divergent: true,
    });
  });
});

describe("applySourceRule: divergência de desvios (limiar absoluto)", () => {
  it("temperatura_desvio usa |Δ| > 0,5 °C, não 25 % relativo", () => {
    // Relativo diria divergente (média 0,05); em absoluto 0,3 °C é ruído.
    expect(applySourceRule("temperatura_desvio", { whoop: 0.2, oura: -0.1 }).divergent).toBe(false);
    expect(applySourceRule("temperatura_desvio", { whoop: 0.4, oura: -0.3 }).divergent).toBe(true);
  });
  it("0,5 °C exatos não divergem; acima divergem", () => {
    expect(applySourceRule("temperatura_desvio", { whoop: 0.3, oura: -0.2 }).divergent).toBe(false);
    expect(applySourceRule("temperatura_desvio", { whoop: 0.31, oura: -0.2 }).divergent).toBe(true);
  });
  it("métricas normais continuam relativas", () => {
    expect(applySourceRule("hrv", { whoop: 100, oura: 60 }).divergent).toBe(true);
  });
});

describe("applySourceRule: erros", () => {
  it("métrica desconhecida", () => {
    expect(() => applySourceRule("inexistente", { whoop: 1 })).toThrow(/inexistente/);
  });
});
