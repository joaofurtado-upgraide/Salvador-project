import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createMigratedDatabase, withClient, type TestDatabase } from "../helpers/db.js";

let db: TestDatabase;
beforeAll(async () => {
  db = await createMigratedDatabase();
});
afterAll(async () => {
  await db.drop();
});

describe("hh_app em arquivo.note", () => {
  it("consegue inserir e ler", async () => {
    await withClient(db.appUrl, async (c) => {
      await c.query("insert into arquivo.note (text) values ('nota de teste')");
      const r = await c.query("select text from arquivo.note");
      expect(r.rows).toEqual([{ text: "nota de teste" }]);
    });
  });

  it.each([
    ["UPDATE", "update arquivo.note set text = 'x'"],
    ["DELETE", "delete from arquivo.note"],
    ["TRUNCATE", "truncate arquivo.note"],
  ])("%s falha com permission denied (42501)", async (_nome, sql) => {
    await withClient(db.appUrl, async (c) => {
      await expect(c.query(sql)).rejects.toMatchObject({ code: "42501" });
    });
  });
});

describe("dono em arquivo.note (trigger)", () => {
  beforeAll(async () => {
    await withClient(db.ownerUrl, (c) =>
      c.query("insert into arquivo.note (text) values ('dono')"),
    );
  });

  it.each([
    ["UPDATE", "update arquivo.note set text = 'x'"],
    ["DELETE", "delete from arquivo.note"],
    ["TRUNCATE", "truncate arquivo.note cascade"],
    ["TRUNCATE (sem chaves estrangeiras)", "truncate arquivo.raw_sync"],
  ])("%s é impedido pelo trigger", async (_nome, sql) => {
    await withClient(db.ownerUrl, async (c) => {
      await expect(c.query(sql)).rejects.toThrow("arquivo é só de acrescentar");
    });
  });
});

describe("catálogo de privilégios do hh_app", () => {
  it("cada tabela de arquivo: sem UPDATE, DELETE nem TRUNCATE (e com triggers)", async () => {
    await withClient(db.ownerUrl, async (c) => {
      const t = await c.query<{ t: string }>(
        "select table_name as t from information_schema.tables where table_schema = 'arquivo' and table_type = 'BASE TABLE'",
      );
      expect(t.rowCount).toBeGreaterThanOrEqual(5);
      for (const { t: tabela } of t.rows) {
        const nome = `arquivo.${tabela}`;
        for (const priv of ["UPDATE", "DELETE", "TRUNCATE"]) {
          const r = await c.query("select has_table_privilege('hh_app', $1, $2) as ok", [
            nome,
            priv,
          ]);
          expect(r.rows[0].ok, `${nome} ${priv}`).toBe(false);
        }
        for (const priv of ["SELECT", "INSERT"]) {
          const r = await c.query("select has_table_privilege('hh_app', $1, $2) as ok", [
            nome,
            priv,
          ]);
          expect(r.rows[0].ok, `${nome} ${priv}`).toBe(true);
        }
        const trg = await c.query<{ n: number }>(
          "select count(*)::int as n from pg_trigger where tgrelid = $1::regclass and not tgisinternal",
          [nome],
        );
        expect(trg.rows[0]?.n, `${nome} triggers`).toBe(2);
      }
    });
  });

  it("nenhuma tabela de nenhum schema tem DELETE nem TRUNCATE (salvo archive_chunk, regenerável); audit_log sem UPDATE", async () => {
    await withClient(db.ownerUrl, async (c) => {
      const t = await c.query<{ s: string; t: string }>(
        `select table_schema as s, table_name as t from information_schema.tables
         where table_schema in ('arquivo','factos','derivados','sistema') and table_type = 'BASE TABLE'`,
      );
      expect(t.rowCount).toBeGreaterThan(25);
      for (const { s, t: tabela } of t.rows) {
        for (const priv of ["DELETE", "TRUNCATE"]) {
          // derivados.archive_chunk é regenerável: reindexar apaga os pedaços de versões antigas.
          if (priv === "DELETE" && `${s}.${tabela}` === "derivados.archive_chunk") continue;
          const r = await c.query("select has_table_privilege('hh_app', $1, $2) as ok", [
            `${s}.${tabela}`,
            priv,
          ]);
          expect(r.rows[0].ok, `${s}.${tabela} ${priv}`).toBe(false);
        }
      }
      const upd = async (tabela: string) =>
        (await c.query("select has_table_privilege('hh_app', $1, 'UPDATE') as ok", [tabela]))
          .rows[0].ok;
      expect(await upd("sistema.audit_log")).toBe(false);
      expect(await upd("sistema.schema_migration")).toBe(false);
      expect(await upd("factos.supplement_change")).toBe(false);
      expect(await upd("derivados.archive_chunk")).toBe(false);
      expect(await upd("factos.supplement_version")).toBe(true);
      expect(await upd("factos.profile")).toBe(true);
      const sel = await c.query(
        "select has_table_privilege('hh_app', 'sistema.schema_migration', 'SELECT') as ok",
      );
      expect(sel.rows[0].ok).toBe(true);
      const ins = await c.query(
        "select has_table_privilege('hh_app', 'sistema.schema_migration', 'INSERT') as ok",
      );
      expect(ins.rows[0].ok).toBe(false);
    });
  });

  it("tabelas futuras do dono herdam as regras (default privileges)", async () => {
    await withClient(db.ownerUrl, async (c) => {
      await c.query("create table arquivo.futura (id int)");
      await c.query("create table factos.futura (id int)");
      const q = async (t: string, p: string) =>
        (await c.query("select has_table_privilege('hh_app', $1, $2) as ok", [t, p])).rows[0].ok;
      expect(await q("arquivo.futura", "INSERT")).toBe(true);
      expect(await q("arquivo.futura", "UPDATE")).toBe(false);
      expect(await q("factos.futura", "UPDATE")).toBe(true);
      expect(await q("factos.futura", "DELETE")).toBe(false);
    });
  });

  it("hh_app não escreve em public", async () => {
    await withClient(db.appUrl, async (c) => {
      await expect(c.query("create table public.x (id int)")).rejects.toMatchObject({
        code: "42501",
      });
    });
  });
});
