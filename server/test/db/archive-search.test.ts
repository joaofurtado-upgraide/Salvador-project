import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createMigratedDatabase, withClient, type TestDatabase } from "../helpers/db.js";

let db: TestDatabase;
beforeAll(async () => {
  db = await createMigratedDatabase();
});
afterAll(async () => {
  await db.drop();
});

describe("pesquisa no arquivo, como hh_app", () => {
  it("f_unaccent é imutável e funciona como hh_app", async () => {
    await withClient(db.appUrl, async (c) => {
      expect((await c.query("select arquivo.f_unaccent('Coração à pressão') as t")).rows[0].t).toBe(
        "Coracao a pressao",
      );
    });
    await withClient(db.ownerUrl, async (c) => {
      const r = await c.query(
        "select provolatile from pg_proc where proname = 'f_unaccent' and pronamespace = 'arquivo'::regnamespace",
      );
      expect(r.rows[0].provolatile).toBe("i");
    });
  });

  it("insert pelo hh_app preenche tsv (sem acentos) e tsv_simple (siglas)", async () => {
    await withClient(db.appUrl, async (c) => {
      const n = await c.query<{ id: string }>(
        "insert into arquivo.note (text) values ('x') returning id",
      );
      await c.query(
        `insert into arquivo.archive_text (note_id, title, summary_pt, tags, body)
         values ($1, 'Consulta', 'Tensão controlada', array['cardiologia', 'hs_crp'], 'hs-CRP 1.2 mg/L; LDL alto')`,
        [n.rows[0]?.id],
      );
      const pt = await c.query(
        "select count(*)::int as n from arquivo.archive_text where tsv @@ websearch_to_tsquery('portuguese', arquivo.f_unaccent('tensao'))",
      );
      expect(pt.rows[0].n).toBe(1);
      const simples = await c.query(
        "select count(*)::int as n from arquivo.archive_text where tsv_simple @@ websearch_to_tsquery('simple', arquivo.f_unaccent('LDL'))",
      );
      expect(simples.rows[0].n).toBe(1);
      const etiqueta = await c.query(
        "select count(*)::int as n from arquivo.archive_text where tsv @@ websearch_to_tsquery('portuguese', 'cardiologia')",
      );
      expect(etiqueta.rows[0].n).toBe(1);
    });
  });

  it("o arquivo continua só de acrescentar depois das colunas novas", async () => {
    await withClient(db.ownerUrl, async (c) => {
      await expect(c.query("update arquivo.archive_text set title = 'x'")).rejects.toThrow(
        "arquivo é só de acrescentar",
      );
    });
  });

  it("sistema.search_miss: hh_app só insere", async () => {
    await withClient(db.appUrl, async (c) => {
      await c.query("insert into sistema.search_miss (query, filters) values ('q', '{}')");
      await expect(c.query("select 1 from sistema.search_miss")).rejects.toMatchObject({
        code: "42501",
      });
      await expect(c.query("update sistema.search_miss set query = 'y'")).rejects.toMatchObject({
        code: "42501",
      });
      await expect(c.query("delete from sistema.search_miss")).rejects.toMatchObject({
        code: "42501",
      });
    });
  });
});
