import { describe, expect, it } from "vitest";
import type { LlmMarker } from "../../src/domain/reading/extract-schema.js";
import { verifyExtraction, type MarkerFlag } from "../../src/domain/reading/verify.js";

const HOJE = "2026-12-15";

function m(over: Partial<LlmMarker> = {}): LlmMarker {
  const r: LlmMarker = {
    printed_name: "Hemoglobina",
    key: "hemoglobina",
    printed_value: "14,8",
    value: 14.8,
    comparator: null,
    unit: "g/dL",
    ref_printed: "13 - 17",
    ref_low: 13,
    ref_high: 17,
    lab_flag: null,
    collected_on: "2026-11-12",
    page: 1,
    legibility: "boa",
    ...over,
  };
  if (over.ref_printed === undefined && ("ref_low" in over || "ref_high" in over)) {
    const f = (n: number | null) =>
      n === null || !Number.isFinite(n) ? null : String(n).replace(".", ",");
    r.ref_printed = [f(r.ref_low), f(r.ref_high)].filter(Boolean).join(" - ") || null;
  }
  return r;
}

function um(over: Partial<LlmMarker> = {}) {
  const r = verifyExtraction({ doc_date: "2026-11-12", markers: [m(over)] }, { today: HOJE });
  return r.markers[0] as (typeof r.markers)[number];
}

describe("verifyExtraction", () => {
  it("marcador limpo: sem flags, original e convertido", () => {
    const x = um();
    expect(x.flags).toEqual([]);
    expect(x).toMatchObject({
      marker: "hemoglobina",
      value: 14.8,
      unit: "g/dL",
      value_converted: 14.8,
      unit_converted: "g/dL",
      ref_low: 13,
      ref_high: 17,
      collected_on: "2026-11-12",
    });
  });

  it("converte valor e referência com o original guardado (mmol/L -> mg/dL)", () => {
    const x = um({
      printed_name: "Glicose em jejum",
      key: "glicemia_jejum",
      printed_value: "5,5",
      value: 5.5,
      unit: "mmol/L",
      ref_low: 3.9,
      ref_high: 5.6,
    });
    expect(x.flags).toEqual([]);
    expect(x.value).toBe(5.5);
    expect(x.unit).toBe("mmol/L");
    expect(x.unit_converted).toBe("mg/dL");
    expect(x.value_converted).toBeCloseTo(99.1, 0);
    expect(x.ref_low_converted).toBeCloseTo(70.3, 0);
  });

  const casos: [string, Partial<LlmMarker>, MarkerFlag][] = [
    ["chave desconhecida", { key: null, printed_name: "Marcador exótico xyz" }, "unknown_marker"],
    ["chave fora do dicionário", { key: "inventada", printed_name: "Coisa x" }, "unknown_marker"],
    ["unidade desconhecida", { unit: "blargs" }, "unit_unknown"],
    ["unidade em falta", { unit: null }, "unit_unknown"],
    ["unidade não convertível (g/dL em mmol/mol)", { unit: "mmol/mol" }, "unit_unknown"],
    ["valor não bate com o impresso", { printed_value: "14,8", value: 148 }, "value_mismatch"],
    ["numérico sem número impresso", { printed_value: "Negativo", value: 3 }, "value_mismatch"],
    ["número impresso sem valor", { printed_value: "14,8", value: null }, "value_mismatch"],
    ["fora do intervalo plausível", { printed_value: "148", value: 148 }, "implausible"],
    ["referência invertida", { ref_low: 17, ref_high: 13 }, "ref_invalid"],
    ["referência não finita", { ref_low: Number.NaN }, "ref_invalid"],
    ["data futura", { collected_on: "2027-01-01" }, "date_invalid"],
    ["data antes de 1900", { collected_on: "1899-12-31" }, "date_invalid"],
    ["data inexistente", { collected_on: "2026-02-30" }, "date_invalid"],
    ["data mal formada", { collected_on: "12/11/2026" }, "date_invalid"],
    ["ilegível", { legibility: "duvidosa" }, "illegible"],
    [
      "chave do LLM contradiz o nome impresso",
      { key: "hematocrito", printed_name: "Hemoglobina" },
      "key_mismatch",
    ],
    [
      "limite que não está na referência impressa",
      { ref_high: 18, ref_printed: "13 - 17" },
      "ref_mismatch",
    ],
    ["limites sem referência impressa", { ref_printed: null }, "ref_mismatch"],
  ];
  it.each(casos)("flag: %s", (_n, over, flag) => {
    expect(um(over).flags).toContain(flag);
  });

  it("vírgula decimal, milhares e valor ambíguo são aceites", () => {
    expect(um({ printed_value: "14,8", value: 14.8 }).flags).toEqual([]);
    expect(um({ printed_value: "14.8", value: 14.8 }).flags).toEqual([]);
    const plaq = {
      printed_name: "Plaquetas",
      key: "plaquetas",
      unit: "10^9/L",
      ref_low: 150,
      ref_high: 400,
    };
    expect(um({ ...plaq, printed_value: "235", value: 235 }).flags).toEqual([]);
    // "1.234" pode ser 1234 (milhares) ou 1,234: aceita-se qualquer das leituras
    expect(um({ ...plaq, printed_value: "1.234", value: 1234 }).flags).toEqual([]);
    expect(um({ ...plaq, printed_value: "1.234", value: 1.234 }).flags).toEqual([]);
    expect(um({ ...plaq, printed_value: "1.234,5", value: 1234.5 }).flags).toEqual([]);
  });

  it("qualitativo (valor nulo, texto sem número) não leva flags de valor nem de unidade", () => {
    const x = um({
      printed_name: "PSA total",
      key: "psa_total",
      printed_value: "Negativo",
      value: null,
      unit: null,
      ref_low: null,
      ref_high: null,
      ref_printed: null,
    });
    expect(x.flags).toEqual([]);
    expect(x).toMatchObject({ value: null, value_text: "Negativo", value_converted: null });
  });

  it("comparador viaja com o valor", () => {
    const x = um({
      printed_name: "PCR",
      key: "crp",
      printed_value: "0,5",
      value: 0.5,
      comparator: "<",
      unit: "mg/L",
      ref_low: null,
      ref_high: 5,
    });
    expect(x.comparator).toBe("<");
    expect(x.value).toBe(0.5);
    expect(x.value_text).toBe("0,5");
  });

  it("sem chave mas com nome conhecido, resolve pelo dicionário (fallback findMarker)", () => {
    const x = um({ key: null, printed_name: "Hemoglobina" });
    expect(x.marker).toBe("hemoglobina");
    expect(x.flags).toEqual([]);
  });

  it("marcador desconhecido guarda o nome impresso como marcador", () => {
    const x = um({ key: null, printed_name: "Marcador Exótico XYZ" });
    expect(x.marker).toBe("marcador_exotico_xyz");
    expect(x.printed_name).toBe("Marcador Exótico XYZ");
  });

  it("colheita em falta usa a data do documento válida, sem flag", () => {
    const x = um({ collected_on: null });
    expect(x.collected_on).toBe("2026-11-12");
    expect(x.flags).toEqual([]);
  });

  it("date_inferred só quando a própria data do documento foi inferida", () => {
    const r = verifyExtraction(
      { doc_date: null, markers: [m({ collected_on: null }), m({ collected_on: "2026-10-05" })] },
      { today: HOJE, fallbackDate: "2026-12-14" },
    );
    expect(r.doc_date_missing).toBe(true);
    expect(r.markers.map((x) => x.flags)).toEqual([["date_inferred"], []]);
  });

  it("referência com limite negativo ('-2 a 2') não dá ref_mismatch", () => {
    const x = um({ ref_printed: "-2 a 2", ref_low: -2, ref_high: 2 });
    expect(x.flags).not.toContain("ref_mismatch");
  });

  it("sem correspondência pelo nome, a chave do LLM mantém-se sem flag", () => {
    const x = um({ key: "hemoglobina", printed_name: "Parâmetro sem nome conhecido" });
    expect(x.marker).toBe("hemoglobina");
    expect(x.flags).toEqual([]);
  });

  it("referência impressa: aceita vírgulas, intervalos colados e comparadores", () => {
    expect(um({ ref_printed: "13-17" }).flags).toEqual([]);
    expect(um({ ref_printed: "13,0 a 17,0" }).flags).toEqual([]);
    expect(um({ ref_printed: "< 17", ref_low: null }).flags).toEqual([]);
  });

  it("comparador na referência: '< x' só é fora se x já está abaixo do limite inferior", () => {
    const base = { printed_name: "PCR", key: "crp", unit: "mg/L", ref_low: 1, ref_high: 5 };
    expect(um({ ...base, printed_value: "0,5", value: 0.5, comparator: "<" }).out_of_range).toBe(
      "low",
    );
    expect(um({ ...base, printed_value: "3", value: 3, comparator: "<" }).out_of_range).toBeNull();
    expect(um({ ...base, printed_value: "9", value: 9, comparator: ">" }).out_of_range).toBe(
      "high",
    );
  });

  it("data da colheita inválida fica nula e assinalada", () => {
    expect(um({ collected_on: "2027-05-05" }).collected_on).toBeNull();
  });

  it("fora da referência: pelos limites, pelo sinal do laboratório e com comparador", () => {
    const r = verifyExtraction(
      {
        doc_date: "2026-11-12",
        markers: [
          m({ printed_value: "12", value: 12 }),
          m({ printed_value: "17,5", value: 17.5 }),
          m({}),
          m({
            printed_name: "Ferritina",
            key: "ferritina",
            printed_value: "20",
            value: 20,
            unit: "ng/mL",
            ref_low: null,
            ref_high: null,
            lab_flag: "L",
          }),
          m({
            printed_name: "Ferritina",
            key: "ferritina",
            printed_value: "20",
            value: 20,
            unit: "ng/mL",
            ref_low: null,
            ref_high: null,
            lab_flag: "N",
          }),
        ],
      },
      { today: HOJE },
    );
    expect(r.markers.map((x) => x.out_of_range)).toEqual(["low", "high", null, "low", null]);
    expect(r.marker_count).toBe(5);
    expect(r.out_of_range_count).toBe(3);
  });

  it("data do documento: do LLM, senão a maior colheita válida, senão a de receção", () => {
    const a = verifyExtraction({ doc_date: "2026-10-01", markers: [] }, { today: HOJE });
    expect(a.doc_date).toBe("2026-10-01");
    expect(a.doc_date_missing).toBe(false);
    const b = verifyExtraction(
      {
        doc_date: null,
        markers: [m({ collected_on: "2026-09-01" }), m({ collected_on: "2026-10-05" })],
      },
      { today: HOJE, fallbackDate: "2026-12-14" },
    );
    expect(b).toMatchObject({ doc_date: "2026-10-05", doc_date_missing: true });
    const c = verifyExtraction(
      { doc_date: "2099-01-01", markers: [] },
      { today: HOJE, fallbackDate: "2026-12-14" },
    );
    expect(c).toMatchObject({ doc_date: "2026-12-14", doc_date_missing: true });
  });
});
