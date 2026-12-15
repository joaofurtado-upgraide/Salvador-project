import { describe, expect, it } from "vitest";
import { createRng } from "../../../src/seed/rng.js";
import { buildDocuments } from "../../../src/seed/labs.js";
import {
  MARKERS,
  findMarker,
  getMarker,
  normalizeName,
} from "../../../src/domain/markers/dictionary.js";
import { isValidUcum, normalizeUnit } from "../../../src/domain/markers/units.js";

describe("dicionário de marcadores", () => {
  it("tem entre 80 e 100 marcadores, com chaves únicas em snake_case", () => {
    expect(MARKERS.length).toBeGreaterThanOrEqual(80);
    expect(MARKERS.length).toBeLessThanOrEqual(100);
    const chaves = MARKERS.map((m) => m.key);
    expect(new Set(chaves).size).toBe(chaves.length);
    for (const k of chaves) expect(k).toMatch(/^[a-z][a-z0-9_]*$/);
  });

  it("unidades canónicas são UCUM válido e a de apresentação normaliza para a canónica", () => {
    for (const m of MARKERS) {
      expect(isValidUcum(m.canonical_unit), `${m.key} canónica`).toBe(true);
      expect(normalizeUnit(m.display_unit), `${m.key} apresentação`).toBe(m.canonical_unit);
      for (const s of m.special ?? []) expect(isValidUcum(s.unit), `${m.key} ${s.unit}`).toBe(true);
    }
  });

  it("não há sinónimos de uma ou duas letras", () => {
    for (const m of MARKERS) {
      for (const sn of m.synonyms) expect(sn.length, `${m.key}: ${sn}`).toBeGreaterThan(2);
    }
  });

  it("limites plausíveis coerentes e massas molares positivas", () => {
    for (const m of MARKERS) {
      expect(m.plausible_low, m.key).toBeLessThan(m.plausible_high);
      if (m.molar_mass !== null) expect(m.molar_mass, m.key).toBeGreaterThan(0);
    }
  });

  it("nomes e sinónimos não são ambíguos entre marcadores", () => {
    const dono = new Map<string, string>();
    for (const m of MARKERS) {
      for (const nome of [m.key.replaceAll("_", " "), m.name_pt, ...m.synonyms]) {
        const n = normalizeName(nome);
        const outro = dono.get(n);
        expect(outro === undefined || outro === m.key, `${n}: ${outro} e ${m.key}`).toBe(true);
        dono.set(n, m.key);
      }
    }
  });

  it("separa os marcadores que parecem iguais", () => {
    for (const k of [
      "crp",
      "hs_crp",
      "vitamina_d_25oh",
      "vitamina_d_125oh",
      "t4_livre",
      "t4_total",
      "testosterona_total",
      "testosterona_livre",
      "glicemia_jejum",
      "glicemia_pos_prandial",
    ]) {
      expect(getMarker(k), k).toBeDefined();
    }
    expect(findMarker("PCR")?.key).toBe("crp");
    expect(findMarker("PCR ultrassensível")?.key).toBe("hs_crp");
    expect(findMarker("hs-CRP")?.key).toBe("hs_crp");
    expect(findMarker("Vitamina D 25-OH")?.key).toBe("vitamina_d_25oh");
    expect(findMarker("1,25 dihidroxivitamina D")?.key).toBe("vitamina_d_125oh");
    expect(findMarker("T4 livre")?.key).toBe("t4_livre");
    expect(findMarker("T4 total")?.key).toBe("t4_total");
    expect(findMarker("Glicose pós-prandial")?.key).toBe("glicemia_pos_prandial");
    expect(findMarker("Glicémia em jejum")?.key).toBe("glicemia_jejum");
    expect(findMarker("glicose")).toBeUndefined();
    expect(findMarker("glicemia")).toBeUndefined();
    expect(findMarker("TGO (AST)")?.key).toBe("tgo_ast");
    expect(findMarker("marcador inventado")).toBeUndefined();
  });

  it("cobre todos os marcadores do gerador, com a mesma unidade e valores plausíveis", () => {
    const docs = buildDocuments(createRng("dicionario"), "2026-12-01");
    const vistos = new Set<string>();
    for (const d of docs) {
      for (const mk of d.extraction.markers) {
        vistos.add(mk.marker);
        const m = getMarker(mk.marker);
        expect(m, mk.marker).toBeDefined();
        expect(m?.display_unit, mk.marker).toBe(mk.unit);
        expect(mk.value, mk.marker).toBeGreaterThan(m!.plausible_low);
        expect(mk.value, mk.marker).toBeLessThan(m!.plausible_high);
      }
    }
    expect(vistos.size).toBeGreaterThanOrEqual(32);
  });
});
