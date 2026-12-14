import { appendFile, cp, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { MIGRATIONS_DIR, migrate } from "../../src/db/migrate.js";
import {
  createEmptyDatabase,
  createMigratedDatabase,
  withClient,
  type TestDatabase,
} from "../helpers/db.js";

describe("extensões", () => {
  let db: TestDatabase;
  beforeAll(async () => {
    db = await createMigratedDatabase();
  });
  afterAll(async () => {
    await db.drop();
  });

  it("vector e unaccent estão disponíveis e instaladas", async () => {
    await withClient(db.ownerUrl, async (c) => {
      const disponiveis = await c.query<{ name: string }>(
        "select name from pg_available_extensions where name in ('vector','unaccent')",
      );
      expect(disponiveis.rows.map((r) => r.name).sort()).toEqual(["unaccent", "vector"]);
      const instaladas = await c.query<{ extname: string }>(
        "select extname from pg_extension where extname in ('vector','unaccent')",
      );
      expect(instaladas.rows.map((r) => r.extname).sort()).toEqual(["unaccent", "vector"]);
    });
  });

  it("cria os quatro schemas e os blocos de suplementos iniciais", async () => {
    await withClient(db.ownerUrl, async (c) => {
      const s = await c.query<{ schema_name: string }>(
        "select schema_name from information_schema.schemata where schema_name in ('arquivo','factos','derivados','sistema')",
      );
      expect(s.rowCount).toBe(4);
      const b = await c.query<{ key: string; time: string }>(
        "select key, time::text from factos.supplement_block order by time",
      );
      expect(b.rows).toEqual([
        { key: "manha", time: "09:00:00" },
        { key: "almoco", time: "13:00:00" },
        { key: "jantar", time: "20:00:00" },
        { key: "noite", time: "22:30:00" },
      ]);
    });
  });
});

describe("runner de migrações", () => {
  const dirs: string[] = [];
  const dbs: TestDatabase[] = [];
  afterAll(async () => {
    await Promise.all(dbs.map((d) => d.drop()));
    await Promise.all(dirs.map((d) => rm(d, { recursive: true, force: true })));
  });

  it("é idempotente: a segunda execução não aplica nada", async () => {
    const db = await createEmptyDatabase();
    dbs.push(db);
    const total = (await readdir(MIGRATIONS_DIR)).filter((f) => f.endsWith(".sql")).length;
    const primeira = await migrate(db.ownerUrl);
    expect(primeira.applied).toHaveLength(total);
    const segunda = await migrate(db.ownerUrl);
    expect(segunda.applied).toEqual([]);
    await withClient(db.ownerUrl, async (c) => {
      const r = await c.query("select count(*)::int as n from sistema.schema_migration");
      expect(r.rows[0].n).toBe(total);
    });
  });

  it("falha, sem aplicar nada, se uma migração já aplicada foi alterada", async () => {
    const db = await createEmptyDatabase();
    dbs.push(db);
    const dir = await mkdtemp(join(tmpdir(), "hh-migrations-"));
    dirs.push(dir);
    await cp(MIGRATIONS_DIR, dir, { recursive: true });
    await migrate(db.ownerUrl, { dir });

    await appendFile(join(dir, "0001_extensions_and_roles.sql"), "\n-- alterada\n");
    await writeFile(join(dir, "9999_nova.sql"), "create table factos.nova_tabela (id int);\n");
    await expect(migrate(db.ownerUrl, { dir })).rejects.toThrow(/0001/);
    await withClient(db.ownerUrl, async (c) => {
      const r = await c.query("select to_regclass('factos.nova_tabela') as t");
      expect(r.rows[0].t).toBeNull();
    });
  });
});
