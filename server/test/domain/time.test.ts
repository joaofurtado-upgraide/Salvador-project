import { describe, expect, it } from "vitest";
import {
  addDays,
  daysBetween,
  lisbonDay,
  lisbonInstant,
  localClock,
  parseDeviceOffset,
} from "../../src/domain/time.js";

describe("time", () => {
  it("lisbonDay usa a hora de Lisboa", () => {
    expect(lisbonDay(new Date("2026-07-01T23:30:00Z"))).toBe("2026-07-02");
    expect(lisbonDay(new Date("2026-12-01T23:30:00Z"))).toBe("2026-12-01");
  });
  it("lisbonInstant: hora cheia de Lisboa, também com a mudança de hora", () => {
    expect(lisbonInstant("2026-12-14", 19).toISOString()).toBe("2026-12-14T19:00:00.000Z");
    expect(lisbonInstant("2026-07-01", 15).toISOString()).toBe("2026-07-01T14:00:00.000Z");
    expect(lisbonInstant("2026-03-29", 3).toISOString()).toBe("2026-03-29T02:00:00.000Z");
    expect(lisbonInstant("2026-10-25", 15).toISOString()).toBe("2026-10-25T15:00:00.000Z");
  });
  it("addDays e daysBetween", () => {
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(daysBetween("2026-12-01", "2026-12-14")).toBe(14);
    expect(daysBetween("2026-12-14", "2026-12-14")).toBe(1);
  });

  it("parseDeviceOffset lê só o desvio de um ISO 8601 com fuso", () => {
    expect(parseDeviceOffset("2026-12-14T09:00:07+00:00")).toBe(0);
    expect(parseDeviceOffset("2026-12-14T09:00:07Z")).toBe(0);
    expect(parseDeviceOffset("2026-07-14T10:00:07+01:00")).toBe(60);
    expect(parseDeviceOffset("2026-12-14T05:30:07.123-03:30")).toBe(-210);
    expect(parseDeviceOffset("2026-12-14T09:00+05:30")).toBe(330);
  });

  it("parseDeviceOffset recusa o que não é válido", () => {
    for (const v of [
      undefined,
      "",
      "ontem",
      "2026-12-14T09:00:07",
      "2026-12-14 09:00:07+00:00",
      "2026-13-14T09:00:07+00:00",
      "2026-12-14T25:00:07+00:00",
      "2026-12-14T09:00:07+15:00",
      "2026-12-14T09:00:07+00:75",
      "x".repeat(200),
    ]) {
      expect(parseDeviceOffset(v), String(v)).toBeNull();
    }
  });

  it("localClock: sem desvio usa Lisboa; com desvio usa o desvio sobre o instante do servidor", () => {
    const agora = new Date("2026-07-15T23:30:00Z");
    expect(localClock(agora, null)).toEqual({ day: "2026-07-16", minutos: 30 });
    expect(localClock(agora, 0)).toEqual({ day: "2026-07-15", minutos: 23 * 60 + 30 });
    expect(localClock(agora, 330)).toEqual({ day: "2026-07-16", minutos: 5 * 60 });
    expect(localClock(new Date("2026-12-14T09:00:07Z"), 120)).toEqual({
      day: "2026-12-14",
      minutos: 11 * 60,
    });
  });
});
