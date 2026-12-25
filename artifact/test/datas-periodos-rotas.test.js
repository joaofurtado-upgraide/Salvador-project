import { describe, expect, it } from "vitest";
import {
  diaCurto,
  diaDaSemanaCurto,
  diaLongo,
  diferencaDias,
  hojeLocal,
  rotuloDia,
  somarDias,
} from "../src/core/datas.js";
import { janela, periodoValido, PERIODOS } from "../src/core/periodos.js";
import { criarPreferencias } from "../src/core/preferencias.js";
import { hashDe, lerRota } from "../src/core/rotas.js";

describe("datas", () => {
  it("hoje é a data local, não a UTC", () => {
    // 23:30 de 14 dez no relógio local do dispositivo.
    expect(hojeLocal(new Date(2026, 11, 14, 23, 30))).toBe("2026-12-14");
    expect(hojeLocal(new Date(2026, 0, 2, 0, 5))).toBe("2026-01-02");
  });

  it("soma dias atravessando mês e ano", () => {
    expect(somarDias("2026-12-14", -6)).toBe("2026-12-08");
    expect(somarDias("2026-12-30", 3)).toBe("2027-01-02");
    expect(somarDias("2026-03-01", -1)).toBe("2026-02-28");
  });

  it("diferença de dias", () => {
    expect(diferencaDias("2026-12-15", "2026-12-14")).toBe(1);
    expect(diferencaDias("2026-03-29", "2026-03-28")).toBe(1);
  });

  it("formatos em português", () => {
    expect(diaCurto("2026-12-14")).toBe("14 dez");
    expect(diaCurto("2025-12-14", "2026-12-14")).toBe("14 dez 2025");
    expect(diaLongo("2026-12-14")).toBe("segunda-feira, 14 de dezembro");
    expect(diaDaSemanaCurto("2026-12-14")).toBe("seg");
  });

  it("rótulos relativos", () => {
    expect(rotuloDia("2026-12-14", "2026-12-14")).toBe("hoje");
    expect(rotuloDia("2026-12-13", "2026-12-14")).toBe("ontem");
    expect(rotuloDia("2026-12-01", "2026-12-14")).toBe("1 dez");
  });
});

describe("períodos", () => {
  it("janelas acabam hoje e têm o número certo de dias", () => {
    expect(janela("7d", "2026-12-14")).toEqual({ from: "2026-12-08", to: "2026-12-14" });
    expect(janela("30d", "2026-12-14")).toEqual({ from: "2026-11-15", to: "2026-12-14" });
    expect(janela("1a", "2026-12-14")).toEqual({ from: "2025-12-15", to: "2026-12-14" });
  });

  it("período desconhecido volta ao de 30 dias", () => {
    expect(periodoValido("xx")).toBe("30d");
    expect(periodoValido(null)).toBe("30d");
    expect(PERIODOS.map((p) => p.id)).toEqual(["7d", "30d", "1a"]);
  });
});

describe("rotas (hash simples)", () => {
  it("lê os ecrãs e a métrica", () => {
    expect(lerRota("#hoje")).toEqual({ ecra: "hoje" });
    expect(lerRota("#metrica-hrv")).toEqual({ ecra: "metrica", metrica: "hrv" });
    expect(lerRota("#metrica-whoop_recovery")).toEqual({
      ecra: "metrica",
      metrica: "whoop_recovery",
    });
    expect(lerRota("#metrica")).toEqual({ ecra: "metrica", metrica: "hrv" });
  });

  it("recusa caminhos e query strings", () => {
    expect(lerRota("#/hoje")).toBeNull();
    expect(lerRota("#hoje?x=1")).toBeNull();
    expect(lerRota("")).toBeNull();
    expect(lerRota("#settings")).toBeNull();
  });

  it("gera o hash", () => {
    expect(hashDe("analises")).toBe("#analises");
    expect(hashDe("metrica", "passos")).toBe("#metrica-passos");
  });
});

describe("preferências (só ecrã e período)", () => {
  function armazemFalso() {
    const dados = new Map();
    return {
      dados,
      getItem: (k) => dados.get(k) ?? null,
      setItem: (k, v) => dados.set(k, v),
    };
  }

  it("guarda apenas o ecrã e o período", () => {
    const a = armazemFalso();
    const p = criarPreferencias(a);
    p.gravarEcra("analises");
    p.gravarPeriodo("1a");
    expect([...a.dados.keys()].sort()).toEqual(["hh.ecra", "hh.periodo"]);
    expect(p.ecra()).toBe("analises");
    expect(p.periodo()).toBe("1a");
  });

  it("ignora valores inválidos", () => {
    const p = criarPreferencias(armazemFalso());
    p.gravarEcra("segredo");
    p.gravarPeriodo("tudo");
    expect(p.ecra()).toBe("hoje");
    expect(p.periodo()).toBe("30d");
  });

  it("sobrevive a um armazenamento que lança ou não existe", () => {
    const lanca = {
      getItem() {
        throw new Error("bloqueado");
      },
      setItem() {
        throw new Error("bloqueado");
      },
    };
    for (const a of [lanca, null]) {
      const p = criarPreferencias(a);
      expect(() => p.gravarEcra("hoje")).not.toThrow();
      expect(p.ecra()).toBe("hoje");
      expect(p.periodo()).toBe("30d");
    }
  });
});
