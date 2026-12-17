import { describe, expect, it } from "vitest";
import {
  DOSSIER_LANGUAGES,
  formatNumber,
  LABELS,
  metricName,
  TRANSLATED_METRICS,
  metricUnit,
} from "../../../src/domain/dossier/i18n.js";
import { METRICS_CATALOG } from "../../../src/domain/metrics-catalog.js";

function folhas(o: unknown, caminho = ""): string[] {
  if (typeof o === "string") return [caminho];
  return Object.entries(o as Record<string, unknown>).flatMap(([k, v]) =>
    folhas(v, caminho ? `${caminho}.${k}` : k),
  );
}

describe("i18n do dossiê (QR11)", () => {
  it("as quatro línguas têm exatamente os mesmos rótulos, todos preenchidos", () => {
    const pt = folhas(LABELS.pt).sort();
    for (const l of DOSSIER_LANGUAGES) {
      expect(folhas(LABELS[l]).sort(), l).toEqual(pt);
      const textos = pt.map(
        (c) =>
          c
            .split(".")
            .reduce((o, k) => (o as Record<string, unknown>)[k], LABELS[l] as unknown) as string,
      );
      for (const t of textos) expect(t.trim().length).toBeGreaterThan(0);
    }
  });

  it("todas as métricas do catálogo têm tradução", () => {
    for (const m of METRICS_CATALOG) expect(TRANSLATED_METRICS, m.key).toContain(m.key);
    expect(metricName("hrv", "x", "pt")).toBe("x");
    expect(metricName("hrv", "x", "en")).toContain("HRV");
    expect(metricName("desconhecida", "Nome pt", "fr")).toBe("Nome pt");
    expect(metricUnit("respirações/min", "en")).toBe("breaths/min");
    expect(metricUnit("ms", "fr")).toBe("ms");
  });

  it("formata números com o separador da língua e sem milhares", () => {
    expect(formatNumber(5.5, "pt")).toBe("5,5");
    expect(formatNumber(5.5, "en")).toBe("5.5");
    expect(formatNumber(12345.67, "fr")).toBe("12345,67");
  });
});
