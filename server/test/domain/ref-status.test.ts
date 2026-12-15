import { describe, expect, it } from "vitest";
import { refStatus } from "../../src/domain/markers/ref-status.js";

describe("refStatus", () => {
  it("compara com os limites do laboratório", () => {
    expect(refStatus(5, 10, 20)).toBe("low");
    expect(refStatus(10, 10, 20)).toBe("normal");
    expect(refStatus(20, 10, 20)).toBe("normal");
    expect(refStatus(21, 10, 20)).toBe("high");
  });
  it("só um limite", () => {
    expect(refStatus(5, null, 10)).toBe("normal");
    expect(refStatus(11, null, 10)).toBe("high");
    expect(refStatus(1, 2, null)).toBe("low");
  });
  it("sem valor numérico ou sem limites numéricos (referência só em texto) é unknown", () => {
    expect(refStatus(null, 1, 2)).toBe("unknown");
    expect(refStatus(5, null, null)).toBe("unknown");
  });
  it("comparadores só decidem quando o limite já está fora da referência", () => {
    expect(refStatus(5, 10, 20, "<")).toBe("low");
    expect(refStatus(15, 10, 20, "<")).toBe("unknown");
    expect(refStatus(25, 10, 20, ">")).toBe("high");
    expect(refStatus(15, 10, 20, ">")).toBe("unknown");
  });
});
