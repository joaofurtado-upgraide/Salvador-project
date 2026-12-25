import { describe, expect, it } from "vitest";
import { summarizeSupplementChange } from "../../src/domain/supplement-summary.js";

const blocos = new Map([
  ["noite", "Noite"],
  ["almoco", "Almoço"],
]);
const base = { supplement: "Magnésio (bisglicinato)", field: null, before: null, after: null };

describe("summarizeSupplementChange", () => {
  it("mudança de bloco usa as etiquetas dos blocos", () => {
    expect(
      summarizeSupplementChange(
        {
          ...base,
          change_type: "time",
          field: "block",
          before: { block: "noite" },
          after: { block: "almoco" },
        },
        blocos,
      ),
    ).toBe("Magnésio: noite → almoço");
  });

  it("dose, início, paragem e retoma", () => {
    const f = (r: Parameters<typeof summarizeSupplementChange>[0]) =>
      summarizeSupplementChange(r, blocos);
    expect(
      f({
        ...base,
        change_type: "dose",
        field: "dose",
        before: { dose: "200 mg" },
        after: { dose: "300 mg" },
      }),
    ).toBe("Magnésio: 200 mg → 300 mg");
    expect(f({ ...base, change_type: "start" })).toBe("Magnésio: início");
    expect(f({ ...base, change_type: "stop" })).toBe("Magnésio: parado");
    expect(f({ ...base, change_type: "resume" })).toBe("Magnésio: retomado");
  });

  it("forma e valores em falta", () => {
    expect(
      summarizeSupplementChange(
        {
          ...base,
          change_type: "form",
          field: "form",
          before: { form: "cápsula" },
          after: { form: "pó" },
        },
        blocos,
      ),
    ).toBe("Magnésio: cápsula → pó");
    expect(summarizeSupplementChange({ ...base, change_type: "dose" }, blocos)).toBe(
      "Magnésio: dose alterada",
    );
  });

  it("comida e lembrete", () => {
    const f = (r: Parameters<typeof summarizeSupplementChange>[0]) =>
      summarizeSupplementChange(r, blocos);
    expect(
      f({
        ...base,
        change_type: "food",
        field: "with_food",
        before: { with_food: false },
        after: { with_food: true },
      }),
    ).toBe("Magnésio: sem comida → com comida");
    expect(
      f({
        ...base,
        change_type: "reminder",
        field: "reminder_delay_min",
        before: { reminder_delay_min: 60 },
        after: { reminder_delay_min: 90 },
      }),
    ).toBe("Magnésio: lembrete 60 min → lembrete 90 min");
    expect(f({ ...base, change_type: "food" })).toBe("Magnésio: comida alterada");
  });
});
