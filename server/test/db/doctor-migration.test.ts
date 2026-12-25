import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { normalizarNome } from "../../src/domain/names.js";
import { createMigratedDatabase, withClient, type TestDatabase } from "../helpers/db.js";

let tdb: TestDatabase;
beforeAll(async () => {
  tdb = await createMigratedDatabase();
});
afterAll(async () => {
  await tdb.drop();
});

describe("migração 0020 (médicos)", () => {
  it("linhas que já repetiam o par ficam com chave distinta e a mais antiga fica limpa", async () => {
    const sql = readFileSync(
      new URL("../../migrations/0020_doctor_contact.sql", import.meta.url),
      "utf8",
    );
    await withClient(tdb.ownerUrl, async (c) => {
      // Volta ao estado anterior à 0020 para exercitar o tratamento de duplicados.
      await c.query("drop index factos.doctor_identity_idx");
      await c.query(
        "alter table factos.doctor drop constraint doctor_language_check, drop column email, drop column clinic, drop column name_key, drop column specialty_key",
      );
      await c.query(
        `insert into factos.doctor (name, specialty, created_at) values
           ('Dra. Inês', 'Cardiologia', now() - interval '2 day'),
           ('dra.  ines', 'cardiologia', now() - interval '1 day'),
           ('Dr. Outro', null, now()),
           ('Dr. PT', null, now()), ('Dr. EN', null, now()), ('Dr. Ingles', null, now())`,
      );
      await c.query(
        `update factos.doctor set language = case name when 'Dr. PT' then 'pt-PT'
           when 'Dr. EN' then 'EN' when 'Dr. Ingles' then 'Inglês' end
         where name in ('Dr. PT', 'Dr. EN', 'Dr. Ingles')`,
      );
      await c.query(sql);
      const r = await c.query<{ name: string; name_key: string }>(
        "select name, name_key from factos.doctor order by created_at",
      );
      expect(r.rows[0]?.name_key).toBe("dra. ines");
      expect(r.rows[1]?.name_key).toMatch(/^dra\. ines#[0-9a-f-]{36}$/);
      expect(r.rows[2]?.name_key).toBe("dr. outro");
      const l = await c.query<{ name: string; language: string | null }>(
        "select name, language from factos.doctor where name in ('Dr. PT', 'Dr. EN', 'Dr. Ingles')",
      );
      const por = Object.fromEntries(l.rows.map((x) => [x.name, x.language]));
      expect(por).toEqual({ "Dr. PT": "pt", "Dr. EN": "en", "Dr. Ingles": null });
    });
  });

  it("a chave SQL coincide com normalizarNome (tabs, newlines, acentos)", async () => {
    const nomes = ["\t Dra.\n  Inês\tÁlvares \n", "  Dr.  JOÃO   Çá ", "Ünï\n\ncode"];
    await withClient(tdb.ownerUrl, async (c) => {
      for (const n of nomes) {
        const r = await c.query<{ k: string }>(
          "select lower(btrim(regexp_replace(public.unaccent($1), '\\s+', ' ', 'g'))) as k",
          [n],
        );
        expect(r.rows[0]?.k).toBe(normalizarNome(n));
      }
    });
  });
});
