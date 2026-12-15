import { describe, expect, it } from "vitest";
import {
  bytesLegiveis,
  duracao,
  numero,
  numeroComSinal,
  origemRotulo,
  referenciaTexto,
  valorComUnidade,
  valorMarcador,
  variacao,
  variacaoDelta,
} from "../src/core/formatar.js";

const NB = "\u00a0";
const MENOS = "−";

describe("números", () => {
  it("usam vírgula decimal e agrupam milhares", () => {
    expect(numero(7.25, 1)).toBe("7,3");
    expect(numero(8432, 0)).toMatch(/^8\s432$/);
    expect(numero(null)).toBe("—");
  });

  it("negativos com sinal de menos verdadeiro", () => {
    expect(numero(-11.3)).toBe(`${MENOS}11,3`);
  });

  it("sinal explícito, sem sinal em zero", () => {
    expect(numeroComSinal(0.31, 2)).toBe("+0,31");
    expect(numeroComSinal(-0.2, 1)).toBe(`${MENOS}0,2`);
    expect(numeroComSinal(0, 1)).toBe("0");
  });
});

describe("duração do sono", () => {
  it("minutos em horas e minutos", () => {
    expect(duracao(432.1)).toBe(`7${NB}h${NB}12${NB}min`);
    expect(duracao(45)).toBe(`45${NB}min`);
    expect(duracao(60)).toBe(`1${NB}h${NB}00${NB}min`);
  });
});

describe("valorComUnidade", () => {
  it("cada métrica com a sua unidade", () => {
    expect(valorComUnidade(432, "min", "sono_duracao")).toBe(`7${NB}h${NB}12${NB}min`);
    expect(valorComUnidade(64, "%", "whoop_recovery")).toBe(`64${NB}%`);
    expect(valorComUnidade(58.4, "ms", "hrv")).toBe(`58${NB}ms`);
    expect(valorComUnidade(52, "bpm", "fc_repouso")).toBe(`52${NB}bpm`);
    expect(valorComUnidade(78, "0-100", "oura_readiness")).toBe("78");
    expect(valorComUnidade(0.3, "°C face ao normal", "temperatura_desvio")).toBe(`+0,3${NB}°C`);
    expect(valorComUnidade(null, "ms", "hrv")).toBe("—");
  });
});

describe("variação face à média de 30 dias", () => {
  it("direção, seta e texto", () => {
    expect(variacao(5)).toEqual({ texto: `+5${NB}%`, direcao: "cima", seta: "▲" });
    expect(variacao(-11.3)).toEqual({ texto: `${MENOS}11,3${NB}%`, direcao: "baixo", seta: "▼" });
    expect(variacao(0).direcao).toBe("igual");
    expect(variacao(0.02).direcao).toBe("igual");
  });

  it("desvios (temperatura) usam a diferença absoluta, com sinal e unidade", () => {
    expect(variacaoDelta(0.12, "°C face ao normal", "temperatura_desvio")).toEqual({
      texto: `+0,12${NB}°C`,
      direcao: "cima",
      seta: "▲",
    });
    expect(variacaoDelta(-0.3, "°C face ao normal", "temperatura_desvio").direcao).toBe("baixo");
    expect(variacaoDelta(null, "°C", "temperatura_desvio").texto).toBe("sem comparação");
  });

  it("sem valor não inventa comparação", () => {
    expect(variacao(null)).toEqual({ texto: "sem comparação", direcao: null, seta: "" });
  });
});

describe("origem, marcadores e ficheiros", () => {
  it("origem do valor", () => {
    expect(origemRotulo("whoop")).toBe("Whoop");
    expect(origemRotulo("average")).toBe("média Whoop e Oura");
    expect(origemRotulo(null)).toBe("");
  });

  it("valor de um marcador, numérico ou em texto", () => {
    expect(valorMarcador({ value: 7.6, unit: "mg/dL" })).toBe(`7,6${NB}mg/dL`);
    expect(valorMarcador({ value: null, value_text: "negativo" })).toBe("negativo");
  });

  it("referência tal como o laboratório a deu", () => {
    expect(referenciaTexto({ ref_text: "3.5 - 7.2" })).toBe(`3.5${NB}–${NB}7.2`);
    expect(referenciaTexto({ ref_text: null, ref_low: null, ref_high: null })).toBe("");
  });

  it("tamanhos", () => {
    expect(bytesLegiveis(16 * 1024 * 1024)).toBe(`16${NB}MiB`);
    expect(bytesLegiveis(2048)).toBe(`2${NB}KiB`);
  });
});
