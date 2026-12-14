import { describe, expect, it } from "vitest";
import { createRng } from "../../src/seed/rng.js";
import { addDays, dayOfWeek, lisbonOffsetMinutes } from "../../src/seed/dates.js";

describe("rng", () => {
  it("a mesma semente dá a mesma sequência", () => {
    const a = createRng("x");
    const b = createRng("x");
    expect([a.next(), a.next(), a.next()]).toEqual([b.next(), b.next(), b.next()]);
  });

  it("sementes diferentes dão sequências diferentes", () => {
    expect(createRng("x").next()).not.toBe(createRng("y").next());
  });

  it("next está em [0, 1) e normal tem média ~0", () => {
    const r = createRng("n");
    let soma = 0;
    for (let i = 0; i < 5000; i++) {
      const v = r.next();
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(1);
      soma += r.normal();
    }
    expect(Math.abs(soma / 5000)).toBeLessThan(0.1);
  });

  it("fork é independente da ordem de consumo do pai", () => {
    const a = createRng("p");
    a.next();
    const b = createRng("p");
    expect(a.fork("z").next()).toBe(b.fork("z").next());
  });
});

describe("datas", () => {
  it("addDays e dayOfWeek", () => {
    expect(addDays("2026-12-14", -14)).toBe("2026-11-30");
    expect(addDays("2026-02-27", 3)).toBe("2026-03-02");
    expect(dayOfWeek("2026-12-14")).toBe(1); // segunda-feira
  });

  it("hora de Lisboa: inverno 0, verão 60 minutos", () => {
    expect(lisbonOffsetMinutes("2026-12-14")).toBe(0);
    expect(lisbonOffsetMinutes("2026-07-01")).toBe(60);
    expect(lisbonOffsetMinutes("2026-03-28")).toBe(0);
    expect(lisbonOffsetMinutes("2026-03-29")).toBe(60);
    expect(lisbonOffsetMinutes("2026-10-24")).toBe(60);
    expect(lisbonOffsetMinutes("2026-10-25")).toBe(0);
  });
});
