import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { MARKERS } from "../../src/domain/markers/dictionary.js";
import { createMigratedDatabase, withClient, type TestDatabase } from "../helpers/db.js";

let db: TestDatabase;
beforeAll(async () => {
  db = await createMigratedDatabase();
});
afterAll(async () => {
  await db.drop();
});

describe("factos.marker_dictionary", () => {
  it("as linhas da migração são iguais a dictionary.json", async () => {
    await withClient(db.ownerUrl, async (c) => {
      const r = await c.query(
        `select key, name_pt, synonyms, canonical_unit, display_unit,
                molar_mass::float8 as molar_mass, loinc,
                plausible_low::float8 as plausible_low, plausible_high::float8 as plausible_high
         from factos.marker_dictionary order by key`,
      );
      const esperado = MARKERS.map((m) => ({
        key: m.key,
        name_pt: m.name_pt,
        synonyms: m.synonyms,
        canonical_unit: m.canonical_unit,
        display_unit: m.display_unit,
        molar_mass: m.molar_mass,
        loinc: m.loinc,
        plausible_low: m.plausible_low,
        plausible_high: m.plausible_high,
      })).sort((a, b) => (a.key < b.key ? -1 : 1));
      expect(r.rows).toEqual(esperado);
    });
  });

  it("o hh_app só lê", async () => {
    await withClient(db.appUrl, async (c) => {
      const r = await c.query("select count(*)::int as n from factos.marker_dictionary");
      expect(r.rows[0].n).toBe(MARKERS.length);
      await expect(
        c.query("update factos.marker_dictionary set name_pt = 'x'"),
      ).rejects.toMatchObject({ code: "42501" });
      await expect(
        c.query(
          "insert into factos.marker_dictionary (key, name_pt, canonical_unit, display_unit, plausible_low, plausible_high) values ('x','x','g','g',0,1)",
        ),
      ).rejects.toMatchObject({ code: "42501" });
      await expect(c.query("delete from factos.marker_dictionary")).rejects.toMatchObject({
        code: "42501",
      });
    });
  });
});
