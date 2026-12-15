import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { normalizeLabFlag, refStatus } from "../../src/domain/markers/ref-status.js";
import { createMigratedDatabase, type TestDatabase } from "../helpers/db.js";
import { openAppDb } from "../helpers/domain.js";

let tdb: TestDatabase;
let h: ReturnType<typeof openAppDb>;
beforeAll(async () => {
  tdb = await createMigratedDatabase();
  h = openAppDb(tdb.appUrl);
});
afterAll(async () => {
  await h.pool.end();
  await tdb.drop();
});

type Caso = [
  v: number | null,
  low: number | null,
  high: number | null,
  cmp: "<" | ">" | null,
  flag: "H" | "L" | null,
];

// A mesma tabela passa pela regra em TS e pela função SQL factos.ref_status.
const CASOS: Array<[Caso, "low" | "normal" | "high" | "unknown"]> = [
  [[5, 10, 20, null, null], "low"],
  [[10, 10, 20, null, null], "normal"],
  [[20, 10, 20, null, null], "normal"],
  [[21, 10, 20, null, null], "high"],
  [[5, null, 10, null, null], "normal"],
  [[11, null, 10, null, null], "high"],
  [[1, 2, null, null, null], "low"],
  [[null, 1, 2, null, null], "unknown"],
  [[5, null, null, null, null], "unknown"],
  [[5, 10, 20, "<", null], "low"],
  [[15, 10, 20, "<", null], "unknown"],
  [[25, 10, 20, ">", null], "high"],
  [[15, 10, 20, ">", null], "unknown"],
  // "< 200" com ref_high 150: o comparador não decide, o sinal não vale (há referência numérica)
  [[200, null, 150, "<", null], "unknown"],
  [[200, null, 150, "<", "H"], "unknown"],
  // sem referência numérica nenhuma, vale o sinal impresso
  [[131, null, null, null, "H"], "high"],
  [[2, null, null, null, "L"], "low"],
  [[null, null, null, null, "H"], "high"],
  [[131, null, null, null, null], "unknown"],
  // com referência numérica, o sinal nunca sobrepõe os números
  [[15, 10, 20, null, "H"], "normal"],
];

describe("factos.ref_status", () => {
  it.each(CASOS)("paridade TS/SQL %j -> %s", async (caso, esperado) => {
    const [v, low, high, cmp, flag] = caso;
    expect(refStatus(v, low, high, cmp, flag)).toBe(esperado);
    const r = await h.db.query<{ s: string }>(
      "select factos.ref_status($1::numeric, $2::numeric, $3::numeric, $4::text, $5::text) as s",
      [v, low, high, cmp, flag],
    );
    expect(r.rows[0]?.s).toBe(esperado);
  });

  it("normalizeLabFlag", () => {
    expect(normalizeLabFlag("H")).toBe("H");
    expect(normalizeLabFlag(" alto ")).toBe("H");
    expect(normalizeLabFlag("↓")).toBe("L");
    expect(normalizeLabFlag("N")).toBeNull();
    expect(normalizeLabFlag(null)).toBeNull();
  });
});
