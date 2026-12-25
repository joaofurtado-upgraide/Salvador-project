import { describe, expect, it } from "vitest";
import {
  convertMarker,
  convertReference,
  isValidUcum,
  normalizeUnit,
} from "../../../src/domain/markers/units.js";
import { MARKERS } from "../../../src/domain/markers/dictionary.js";

describe("normalizeUnit", () => {
  const casos: Array<[string, string]> = [
    ["mg/dl", "mg/dL"],
    ["mg/dL", "mg/dL"],
    ["MG/DL", "mg/dL"],
    ["µg/L", "ug/L"],
    ["μg/L", "ug/L"],
    ["ug/L", "ug/L"],
    ["mcg/dL", "ug/dL"],
    ["mmol/l", "mmol/L"],
    ["µmol/L", "umol/L"],
    ["x10^9/L", "10*9/L"],
    ["X 10^9 / L", "10*9/L"],
    ["10^3/µL", "10*3/uL"],
    ["10³/µL", "10*3/uL"],
    ["10e9/L", "10*9/L"],
    ["10^12/L", "10*12/L"],
    ["/µL", "/uL"],
    ["/mm3", "/mm3"],
    ["/mm³", "/mm3"],
    ["milhões/µL", "10*6/uL"],
    ["mil/µL", "10*3/uL"],
    ["fl", "fL"],
    ["g/dl", "g/dL"],
    ["g/100 mL", "g/(100.mL)"],
    ["u/l", "U/L"],
    ["UI/L", "[IU]/L"],
    ["IU/L", "[IU]/L"],
    ["mUI/mL", "m[IU]/mL"],
    ["mIU/L", "m[IU]/L"],
    ["µUI/mL", "u[IU]/mL"],
    ["uUI/mL", "u[IU]/mL"],
    ["mEq/L", "meq/L"],
    ["mL/min/1.73m2", "mL/min/{1.73_m2}"],
    ["mL/min/1,73 m²", "mL/min/{1.73_m2}"],
    ["mL/min/1.73 m^2", "mL/min/{1.73_m2}"],
    ["%", "%"],
    ["mm/h", "mm/h"],
    ["seg", "s"],
    ["", "1"],
    ["ratio", "1"],
    ["mm/1h", "mm/h"],
    ["mm/1ª hora", "mm/h"],
    ["mm/1ªhora", "mm/h"],
    ["G/L", "10*9/L"],
    ["T/L", "10*12/L"],
    ["g/L", "g/L"],
    ["mU/L", "mU/L"],
    ["µU/mL", "uU/mL"],
  ];
  it.each(casos)("%j -> %j", (entrada, esperado) => {
    expect(normalizeUnit(entrada)).toBe(esperado);
  });
});

describe("isValidUcum", () => {
  it("aceita códigos UCUM e rejeita lixo", () => {
    expect(isValidUcum("mg/dL")).toBe(true);
    expect(isValidUcum("10*12/L")).toBe(true);
    expect(isValidUcum("u[IU]/mL")).toBe(true);
    expect(isValidUcum("banana/L")).toBe(false);
  });
});

describe("convertMarker (tabela)", () => {
  // [marcador, valor, unidade impressa, valor esperado, unidade esperada, casas decimais]
  const casos: Array<[string, number, string, number, string, number]> = [
    // identidade e normalização
    ["glicemia_jejum", 92, "mg/dl", 92, "mg/dL", 6],
    ["glicemia_jejum", 92, "MG/DL", 92, "mg/dL", 6],
    ["hba1c", 6.5, "%", 6.5, "%", 6],
    // massa <-> mol (com massa molar)
    ["glicemia_jejum", 5.5, "mmol/L", 99.0858, "mg/dL", 3],
    ["glicemia_pos_prandial", 7.8, "mmol/L", 140.52, "mg/dL", 2],
    ["ureia", 5, "mmol/L", 30.03, "mg/dL", 3],
    ["creatinina", 88.4, "µmol/L", 1, "mg/dL", 2],
    ["acido_urico", 357, "µmol/L", 6.0013, "mg/dL", 3],
    ["colesterol_total", 5, "mmol/L", 193.325, "mg/dL", 3],
    ["colesterol_ldl", 3, "mmol/L", 115.995, "mg/dL", 3],
    ["colesterol_hdl", 1.3, "mmol/L", 50.2645, "mg/dL", 3],
    ["trigliceridos", 1.7, "mmol/L", 150.5231, "mg/dL", 3],
    ["bilirrubina_total", 17, "µmol/L", 0.9939, "mg/dL", 3],
    ["calcio", 2.4, "mmol/L", 9.6187, "mg/dL", 3],
    ["magnesio_serico", 0.85, "mmol/L", 2.0659, "mg/dL", 3],
    ["ferro", 20, "µmol/L", 111.69, "ug/dL", 2],
    ["vitamina_d_25oh", 75, "nmol/L", 30.048, "ng/mL", 3],
    ["vitamina_d_25oh", 40, "µg/L", 40, "ng/mL", 6],
    ["vitamina_b12", 300, "pmol/L", 406.611, "pg/mL", 3],
    ["testosterona_total", 15, "nmol/L", 432.63, "ng/dL", 2],
    ["testosterona_total", 4.5, "ng/mL", 450, "ng/dL", 6],
    ["cortisol", 400, "nmol/L", 14.498, "ug/dL", 3],
    ["sodio", 140, "mEq/L", 140, "mmol/L", 6],
    ["potassio", 4.2, "mmol/l", 4.2, "mmol/L", 6],
    ["sodio", 322, "mg/dL", 140.0609, "mmol/L", 3],
    ["lactato", 18, "mg/dL", 1.9982, "mmol/L", 3],
    // massa/volume
    ["psa_total", 1.4, "µg/L", 1.4, "ng/mL", 6],
    ["ferritina", 150, "ug/L", 150, "ng/mL", 6],
    ["hemoglobina", 140, "g/L", 14, "g/dL", 6],
    ["albumina", 42, "g/L", 4.2, "g/dL", 6],
    ["crp", 5, "mg/dL", 50, "mg/L", 6],
    ["hs_crp", 0.15, "mg/dL", 1.5, "mg/L", 6],
    ["hs_crp", 2, "mg/L", 2, "mg/L", 6],
    ["fibrinogenio", 3, "g/L", 300, "mg/dL", 6],
    ["cortisol", 14, "µg/dL", 14, "ug/dL", 6],
    // contagens
    ["leucocitos", 6500, "/µL", 6.5, "10^9/L", 6],
    ["leucocitos", 6500, "/mm3", 6.5, "10^9/L", 6],
    ["leucocitos", 6.5, "x10^3/µL", 6.5, "10^9/L", 6],
    ["leucocitos", 6.5, "10^9/L", 6.5, "10^9/L", 6],
    ["plaquetas", 250, "10^3/µL", 250, "10^9/L", 6],
    ["plaquetas", 250000, "/µL", 250, "10^9/L", 6],
    ["eritrocitos", 4.9, "x10^12/L", 4.9, "10^12/L", 6],
    ["eritrocitos", 4.9, "10^6/µL", 4.9, "10^12/L", 6],
    ["eritrocitos", 4.9, "milhões/µL", 4.9, "10^12/L", 6],
    ["neutrofilos_abs", 3500, "/µL", 3.5, "10^9/L", 6],
    // fração e percentagem
    ["hematocrito", 0.44, "L/L", 44, "%", 6],
    ["hematocrito", 44, "%", 44, "%", 6],
    // enzimas: UI/L e U/L são o mesmo
    ["tgo_ast", 30, "UI/L", 30, "U/L", 6],
    ["tgp_alt", 26, "u/l", 26, "U/L", 6],
    ["ggt", 28, "IU/L", 28, "U/L", 6],
    ["ldh", 3.5, "µkat/L", 210.0, "U/L", 0],
    // hormonas em unidades internacionais
    ["tsh", 2.1, "mUI/L", 2.1, "uUI/mL", 6],
    ["tsh", 2.1, "µUI/mL", 2.1, "uUI/mL", 6],
    ["tsh", 2100, "µUI/L", 2.1, "uUI/mL", 6],
    ["insulina", 10, "mUI/L", 10, "uUI/mL", 6],
    ["insulina", 60, "pmol/L", 8.64, "uUI/mL", 3],
    ["fsh", 5, "UI/L", 5, "mUI/mL", 6],
    ["lh", 5, "mIU/mL", 5, "mUI/mL", 6],
    ["anti_tpo", 12, "UI/mL", 12, "UI/mL", 6],
    // HbA1c: fórmula IFCC -> NGSP
    ["hba1c", 48, "mmol/mol", 6.54304, "%", 5],
    ["hba1c", 31, "mmol/mol", 4.98788, "%", 5],
    // UI de vitaminas
    ["vitamina_d_25oh", 2000, "UI/L", 50, "ng/mL", 6],
    ["vitamina_d_25oh", 5, "UI/mL", 125, "ng/mL", 6],
    ["vitamina_a", 100, "UI/dL", 30, "ug/dL", 6],
    // eGFR e adimensionais
    ["tfg_estimada", 85, "mL/min/1.73m2", 85, "mL/min/1.73m2", 6],
    ["tfg_estimada", 85, "mL/min/1,73 m²", 85, "mL/min/1.73m2", 6],
    ["inr", 1.1, "", 1.1, "1", 6],
    ["tempo_protrombina", 12, "seg", 12, "s", 6],
    ["vs", 8, "mm/h", 8, "mm/h", 6],
    ["vs", 8, "mm/1ª hora", 8, "mm/h", 6],
    ["leucocitos", 6.5, "G/L", 6.5, "10^9/L", 6],
    ["eritrocitos", 4.9, "T/L", 4.9, "10^12/L", 6],
    // HbA1c como fração é x100, nunca a fórmula IFCC
    ["hba1c", 0.065, "ratio", 6.5, "%", 6],
    ["hba1c", 0.065, "1", 6.5, "%", 6],
    ["hba1c", 0.065, "L/L", 6.5, "%", 6],
    ["saturacao_transferrina", 0.3, "1", 30, "%", 6],
    // "U" solto em hormonas é UI
    ["tsh", 2.1, "mU/L", 2.1, "uUI/mL", 6],
    ["tsh", 2.1, "µU/mL", 2.1, "uUI/mL", 6],
    ["insulina", 10, "µU/mL", 10, "uUI/mL", 6],
    ["insulina", 10, "mU/L", 10, "uUI/mL", 6],
    ["fsh", 5, "U/L", 5, "mUI/mL", 6],
    ["anti_tpo", 12, "U/mL", 12, "UI/mL", 6],
  ];
  it.each(casos)("%s %s %s", (key, valor, unidade, esperado, unidadeEsperada, casas) => {
    const r = convertMarker(key, valor, unidade);
    if ("error" in r) throw new Error(`erro inesperado: ${r.error}`);
    expect(r.unit).toBe(unidadeEsperada);
    expect(r.value).toBeCloseTo(esperado, casas);
  });

  it("devolve o valor sem ruído de vírgula flutuante", () => {
    expect(convertMarker("plaquetas", 250, "10^3/µL")).toEqual({ value: 250, unit: "10^9/L" });
    expect(convertMarker("leucocitos", 6500, "/µL")).toEqual({ value: 6.5, unit: "10^9/L" });
  });

  const erros: Array<[string, number, string, "unit_unknown" | "not_convertible"]> = [
    ["glicemia_jejum", 5, "foo", "unit_unknown"],
    ["hemoglobina", 14, "banana/L", "unit_unknown"],
    ["glicemia_jejum", 5, "", "unit_unknown"],
    ["hemoglobina", 14, "mmol/L", "not_convertible"], // sem massa molar
    ["hematocrito", 44, "mg/dL", "not_convertible"],
    ["lipase", 5, "mmol/L", "not_convertible"],
    ["psa_total", 1.4, "mmol/L", "not_convertible"],
    ["glicemia_jejum", 92, "U/L", "not_convertible"],
    ["hba1c", 48, "mmol/L", "not_convertible"],
    ["glicemia_jejum", Number.NaN, "mg/dL", "not_convertible"],
    ["inr", 95, "%", "not_convertible"],
    ["inr", 1.1, "mg/dL", "not_convertible"],
    ["hematocrito", 0.44, "mmol/mol", "not_convertible"],
    ["rdw", 0.14, "1", "not_convertible"],
    ["rdw", 0.14, "L/L", "not_convertible"],
    ["hba1c", 6.5, "mmol/L", "not_convertible"],
  ];
  it.each(erros)("%s %s %j -> erro %s", (key, valor, unidade, erro) => {
    expect(convertMarker(key, valor, unidade)).toEqual({ error: erro });
  });

  it("marcador desconhecido é erro de programação", () => {
    expect(() => convertMarker("nao_existe", 1, "mg/dL")).toThrow();
  });
});

describe("convertMarker (para cada marcador do dicionário)", () => {
  const MASSA = { p: 1e-12, n: 1e-9, u: 1e-6, m: 1e-3, "": 1 } as const;
  const VOLUME = { d: 0.1, m: 1e-3, u: 1e-6, "": 1 } as const;

  it("o valor na unidade canónica não muda, com a unidade de apresentação", () => {
    for (const m of MARKERS) {
      const r = convertMarker(m.key, 1.5, m.display_unit);
      expect(r, m.key).toEqual({ value: 1.5, unit: m.display_unit });
    }
  });

  it("massa/volume -> mol/L usa a massa molar do dicionário", () => {
    let n = 0;
    for (const m of MARKERS) {
      const c = /^(p|n|u|m)?g\/(d|m|u)?L$/.exec(m.canonical_unit);
      if (!c || m.molar_mass === null) continue;
      n++;
      // 1 mmol/L em g/L = molar_mass / 1000; na unidade canónica divide-se pelos fatores.
      const esperado =
        (m.molar_mass / 1000 / MASSA[(c[1] ?? "") as keyof typeof MASSA]) *
        (VOLUME[(c[2] ?? "") as keyof typeof VOLUME] / 1);
      const r = convertMarker(m.key, 1, "mmol/L");
      if ("error" in r) throw new Error(`${m.key}: ${r.error}`);
      expect(r.value, m.key).toBeCloseTo(esperado, 6);
    }
    expect(n).toBeGreaterThan(30);
  });

  it("mol/L -> massa/volume (marcadores com unidade canónica molar)", () => {
    for (const m of MARKERS) {
      const c = /^(m|u|n)?mol\/L$/.exec(m.canonical_unit);
      if (!c || m.molar_mass === null) continue;
      const r = convertMarker(m.key, 1, "mg/dL");
      if ("error" in r) throw new Error(`${m.key}: ${r.error}`);
      // 1 mg/dL = 0,01 g/L = 0,01/molar_mass mol/L.
      const fator = { m: 1e3, u: 1e6, n: 1e9 }[c[1] as "m" | "u" | "n"];
      expect(r.value, m.key).toBeCloseTo((0.01 / m.molar_mass) * fator, 6);
    }
  });

  it("marcadores sem massa molar não convertem massa <-> mol", () => {
    for (const m of MARKERS) {
      if (m.molar_mass !== null) continue;
      if (!/^(p|n|u|m)?g\/(d|m|u)?L$/.test(m.canonical_unit)) continue;
      expect(convertMarker(m.key, 1, "mmol/L"), m.key).toEqual({ error: "not_convertible" });
    }
  });
});

describe("convertReference", () => {
  it("converte os dois limites com o mesmo fator", () => {
    const r = convertReference("glicemia_jejum", { low: 3.9, high: 5.6 }, "mmol/L");
    if ("error" in r) throw new Error(r.error);
    expect(r.unit).toBe("mg/dL");
    expect(r.low).toBeCloseTo(70.26, 2);
    expect(r.high).toBeCloseTo(100.89, 2);
  });
  it("limites ausentes ficam null", () => {
    expect(convertReference("hs_crp", { low: null, high: 0.3 }, "mg/dL")).toEqual({
      low: null,
      high: 3,
      unit: "mg/L",
    });
  });
  it("aplica a fórmula afim da HbA1c a cada limite", () => {
    const r = convertReference("hba1c", { low: 20, high: 42 }, "mmol/mol");
    if ("error" in r) throw new Error(r.error);
    expect(r.low).toBeCloseTo(3.98, 2);
    expect(r.high).toBeCloseTo(5.99, 2);
  });
  it("propaga os erros", () => {
    expect(convertReference("hemoglobina", { low: 1, high: 2 }, "mmol/L")).toEqual({
      error: "not_convertible",
    });
    expect(convertReference("hemoglobina", { low: 1, high: 2 }, "foo")).toEqual({
      error: "unit_unknown",
    });
  });
});
