import { describe, expect, it } from "vitest";
import { buildExport } from "../../src/seed/export.js";
import { generate, GENERATOR_VERSION } from "../../src/seed/generate.js";

const data = generate({ seed: "teste", anchorDate: "2026-12-14" });
const out = buildExport(data);

describe("exportação para o dataset de UI", () => {
  it("traz versão, seed e dias com day_offset (0 = âncora)", () => {
    expect(out.generator_version).toBe(GENERATOR_VERSION);
    expect(out.seed).toBe("teste");
    expect(out.days).toHaveLength(90);
    expect(out.days[0]?.day_offset).toBe(-89);
    expect(out.days[89]?.day_offset).toBe(0);
    expect(out.days[89]?.metrics["hrv"]?.value).toBeGreaterThan(50);
  });

  it("inclui suplementos com versões e mudanças, análises e medições", () => {
    expect(out.supplements).toHaveLength(8);
    const mg = out.supplements.find((s) => /magn/i.test(s.name));
    expect(mg?.changes.some((c) => c.change_type === "time" && c.effective_day_offset === -3)).toBe(
      true,
    );
    expect(mg?.versions[1]?.valid_from_offset).toBe(-3);
    expect(out.lab_reports.map((l) => l.day_offset)).toEqual([-80, -14]);
    expect(out.lab_reports[1]?.markers.length).toBeGreaterThanOrEqual(20);
    expect(out.days.flatMap((d) => d.measurements).length).toBe(data.measurements.length);
  });

  it("não tem datas absolutas", () => {
    expect(JSON.stringify(out)).not.toMatch(/\d{4}-\d{2}-\d{2}/);
  });
});
