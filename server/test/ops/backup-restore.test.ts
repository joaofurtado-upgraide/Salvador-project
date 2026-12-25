import { randomBytes } from "node:crypto";
import { readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { Readable } from "node:stream";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb } from "../../src/db/db.js";
import { assertDumpVersion, runBackupNow } from "../../src/ops/backup.js";
import { MemoryBackupStore } from "../../src/ops/backup-store.js";
import { ensureAppRole, parseRestoreArgs, restoreBackup } from "../../src/ops/restore.js";
import type { PgTools } from "../../src/ops/pg-tools.js";
import { generate } from "../../src/seed/generate.js";
import { loadSeed } from "../../src/seed/load.js";
import {
  createEmptyDatabase,
  createMigratedDatabase,
  withClient,
  type TestDatabase,
} from "../helpers/db.js";
import { openAppDb } from "../helpers/domain.js";
import { dockerTools, testPgTools } from "../helpers/pg-tools.js";
import { PostgreSqlContainer } from "@testcontainers/postgresql";

const tools = testPgTools();
const chave = randomBytes(32);
const AGORA = new Date("2026-12-16T03:30:00Z");

let origem: TestDatabase;
let alvo: TestDatabase;
const store = new MemoryBackupStore();

/** Contagem de linhas de todas as tabelas dos esquemas da aplicação, por nome. */
async function contagens(url: string): Promise<Record<string, number>> {
  return withClient(url, async (c: pg.Client) => {
    const tabelas = await c.query<{ s: string; t: string }>(
      `select schemaname as s, tablename as t from pg_tables
        where schemaname in ('arquivo', 'factos', 'derivados', 'sistema') order by 1, 2`,
    );
    const r: Record<string, number> = {};
    for (const { s, t } of tabelas.rows) {
      const n = await c.query<{ n: string }>(`select count(*)::text as n from ${s}.${t}`);
      r[`${s}.${t}`] = Number(n.rows[0]!.n);
    }
    return r;
  });
}

describe.skipIf(!tools)("backup e restauro (pg_dump real)", () => {
  beforeAll(async () => {
    origem = await createMigratedDatabase();
    alvo = await createEmptyDatabase();
    const h = openAppDb(origem.appUrl);
    try {
      await loadSeed(
        createDb(h.pool),
        generate({ seed: "teste-backup", anchorDate: "2026-12-14" }),
      );
    } finally {
      await h.pool.end();
    }
  });
  afterAll(async () => {
    await origem?.drop();
    await alvo?.drop();
  });

  it("backup e restauro do seed: as contagens das tabelas coincidem (QR10)", async () => {
    const antes = await contagens(origem.ownerUrl);
    expect(antes["factos.daily_metric"]).toBeGreaterThan(0);

    const r = await runBackupNow({
      databaseUrl: origem.ownerUrl,
      key: chave,
      store,
      pg: tools!,
      now: AGORA,
    });
    expect(r.key).toBe("backups/2026/12/16.dump.enc");
    expect(r.size_bytes).toBeGreaterThan(1000);
    const guardado = store.objects.get(r.key)!;
    expect(guardado.subarray(0, 4).toString()).toBe("HHBK");
    // O que está no bucket é cifrado: não leva o cabeçalho do formato custom do pg_dump.
    expect(guardado.includes(Buffer.from("PGDMP"))).toBe(false);
    // Nada fica no disco temporário.
    expect((await readdir(tmpdir())).filter((n) => n.startsWith("hh-backup-"))).toEqual([]);

    await restoreBackup({ store, key: chave, pg: tools! }, r.key, alvo.ownerUrl);
    expect(await contagens(alvo.ownerUrl)).toEqual(antes);
  });

  it("recusa restaurar para uma base que não está vazia", async () => {
    await expect(
      restoreBackup(
        { store, key: chave, pg: tools! },
        "backups/2026/12/16.dump.enc",
        alvo.ownerUrl,
      ),
    ).rejects.toMatchObject({ code: "restore_target_not_empty" });
  });

  it("chave errada: o restauro falha e a base de destino fica vazia", async () => {
    const vazia = await createEmptyDatabase();
    try {
      await expect(
        restoreBackup(
          { store, key: randomBytes(32), pg: tools! },
          "backups/2026/12/16.dump.enc",
          vazia.ownerUrl,
        ),
      ).rejects.toMatchObject({ code: "backup_decrypt_failed" });
      expect(Object.keys(await contagens(vazia.ownerUrl))).toEqual([]);
    } finally {
      await vazia.drop();
    }
  });

  it("restauro para um Postgres novo, sem o papel hh_app: cria o papel e mantém os GRANT (I2)", async () => {
    // Cluster à parte: o papel é global ao cluster, por isso não se pode apagar no dos outros testes.
    const novo = await new PostgreSqlContainer("pgvector/pgvector:pg17").start();
    try {
      const url = novo.getConnectionUri();
      const antes = await withClient(url, (c) =>
        c.query("select 1 from pg_roles where rolname = 'hh_app'"),
      );
      expect(antes.rowCount).toBe(0);
      await restoreBackup(
        { store, key: chave, pg: dockerTools(novo.getId()) },
        "backups/2026/12/16.dump.enc",
        url,
      );
      const grants = await withClient(url, (c) =>
        c.query<{ privilege_type: string }>(
          `select privilege_type from information_schema.role_table_grants
            where grantee = 'hh_app' and table_schema = 'arquivo' and table_name = 'note'`,
        ),
      );
      const privilegios = grants.rows.map((r) => r.privilege_type).sort();
      expect(privilegios).toEqual(["INSERT", "SELECT"]); // o arquivo só acrescenta
      await ensureAppRole(url); // idempotente
    } finally {
      await novo.stop();
    }
  }, 180_000);

  it("aplica a retenção depois de enviar", async () => {
    const s = new MemoryBackupStore();
    for (let d = 1; d <= 28; d++) {
      s.objects.set(`backups/2026/10/${String(d).padStart(2, "0")}.dump.enc`, Buffer.from("x"));
      s.objects.set(`backups/2026/11/${String(d).padStart(2, "0")}.dump.enc`, Buffer.from("x"));
    }
    const r = await runBackupNow({
      databaseUrl: origem.ownerUrl,
      key: chave,
      store: s,
      pg: tools!,
      now: AGORA,
    });
    expect(r.removed).toBeGreaterThan(0);
    const chaves = await s.list("backups/");
    expect(chaves).toContain("backups/2026/12/16.dump.enc");
    expect(chaves).toContain("backups/2026/10/01.dump.enc");
    expect(chaves).toContain("backups/2026/11/01.dump.enc");
    expect(chaves).not.toContain("backups/2026/10/02.dump.enc");
    // 30 mais recentes (hoje, 28 de novembro e 28 de outubro) + o dia 1 de outubro (o de novembro já está lá)
    expect(chaves.length).toBe(31);
  });
});

describe("verificação de versão e argumentos", () => {
  function falsa(major: number): PgTools {
    return {
      dumpMajor: async () => major,
      restoreMajor: async () => major,
      dump: () => ({ stream: Readable.from([]), done: Promise.resolve() }),
      restore: async () => undefined,
    };
  }
  let db: TestDatabase;
  beforeAll(async () => {
    db = await createMigratedDatabase();
  });
  afterAll(async () => {
    await db?.drop();
  });

  it("pg_dump mais antigo do que o servidor falha com código estável", async () => {
    await expect(assertDumpVersion(falsa(12), db.ownerUrl)).rejects.toMatchObject({
      code: "pg_dump_version_too_old",
    });
    await expect(assertDumpVersion(falsa(99), db.ownerUrl)).resolves.toBeUndefined();
  });

  it("o backup não arranca (nem grava nada) com pg_dump antigo", async () => {
    const s = new MemoryBackupStore();
    await expect(
      runBackupNow({ databaseUrl: db.ownerUrl, key: chave, store: s, pg: falsa(12), now: AGORA }),
    ).rejects.toMatchObject({ code: "pg_dump_version_too_old" });
    expect(s.objects.size).toBe(0);
  });

  it("pg_dump que falha: nada é enviado e o código é pg_dump_failed", async () => {
    const s = new MemoryBackupStore();
    const mau: PgTools = {
      ...falsa(99),
      dump: () => {
        const done = Promise.reject(Object.assign(new Error("x"), { code: "pg_dump_failed" }));
        done.catch(() => undefined);
        return { stream: Readable.from([Buffer.from("parcial")]), done };
      },
    };
    await expect(
      runBackupNow({ databaseUrl: db.ownerUrl, key: chave, store: s, pg: mau, now: AGORA }),
    ).rejects.toMatchObject({ code: "pg_dump_failed" });
    expect(s.objects.size).toBe(0);
  });

  it("ligação impossível: código estável backup_db_unreachable", async () => {
    await expect(
      assertDumpVersion(falsa(99), "postgres://u:p@127.0.0.1:1/x"),
    ).rejects.toMatchObject({ code: "backup_db_unreachable" });
  });

  it("parseRestoreArgs", () => {
    expect(parseRestoreArgs(["--file", "a", "--target", "b"])).toEqual({ file: "a", target: "b" });
    expect(() => parseRestoreArgs(["--file", "a"])).toThrow(/Uso/);
    expect(() => parseRestoreArgs(["--x", "a"])).toThrow(/desconhecida/);
  });
});
