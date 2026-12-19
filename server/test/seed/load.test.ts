import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { generate, GENERATOR_VERSION } from "../../src/seed/generate.js";
import { ingestDoctors } from "../../src/domain/ingest-brain.js";
import { loadSeed } from "../../src/seed/load.js";
import { parseArgs, runStaging } from "../../src/seed/cli.js";
import { createMigratedDatabase, type TestDatabase } from "../helpers/db.js";
import { contar, openAppDb } from "../helpers/domain.js";

const TABELAS = [
  "arquivo.raw_sync",
  "arquivo.document",
  "arquivo.document_extraction",
  "arquivo.note",
  "arquivo.archive_text",
  "factos.daily_metric",
  "factos.workout",
  "factos.supplement",
  "factos.supplement_version",
  "factos.supplement_change",
  "factos.intake",
  "factos.measurement",
  "factos.profile",
  "factos.medication",
  "factos.doctor",
  "factos.document_status",
  "factos.lab_marker",
  "sistema.seed_run",
];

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

const data = generate({ seed: "teste-carga", anchorDate: "2026-12-14" });

async function contagens(): Promise<number[]> {
  const r: number[] = [];
  for (const t of TABELAS) r.push(await contar(h.db, t));
  return r;
}

describe("carregamento do seed", () => {
  it("carrega tudo pelos casos de uso e regista o seed_run", async () => {
    const r = await loadSeed(h.db, data);
    expect(r.status).toBe("loaded");

    expect(await contar(h.db, "arquivo.raw_sync")).toBe(data.raw_pages.length);
    expect(await contar(h.db, "factos.daily_metric")).toBe(data.metrics.length);
    expect(await contar(h.db, "factos.workout")).toBe(data.workouts.length);
    expect(await contar(h.db, "factos.supplement")).toBe(8);
    expect(await contar(h.db, "factos.intake")).toBe(data.intakes.length);
    expect(await contar(h.db, "factos.measurement")).toBe(data.measurements.length);
    expect(await contar(h.db, "factos.doctor")).toBe(2);
    expect(await contar(h.db, "factos.medication")).toBe(1);
    expect(await contar(h.db, "factos.profile")).toBe(1);
    expect(await contar(h.db, "arquivo.note")).toBe(2);
    expect(await contar(h.db, "arquivo.document")).toBe(3);
    expect(await contar(h.db, "sistema.seed_run")).toBe(1);

    const st = await h.db.query<{ status: string; n: string }>(
      "select status, count(*)::text n from factos.document_status group by status",
    );
    expect(st.rows).toEqual([{ status: "confirmed", n: "3" }]);
    const hs = await h.db.query("select 1 from factos.lab_marker where marker = 'hs_crp'");
    expect(hs.rowCount).toBe(1);
    const run = await h.db.query<{ seed: string; generator_version: string }>(
      "select seed, generator_version from sistema.seed_run",
    );
    expect(run.rows[0]).toEqual({ seed: "teste-carga", generator_version: GENERATOR_VERSION });
  }, 60_000);

  it("as métricas ligam ao arquivo e o magnésio ficou ao almoço", async () => {
    const r = await h.db.query<{ n: string }>(
      "select count(*)::text n from factos.daily_metric where cardinality(raw_sync_ids) = 0",
    );
    expect(Number(r.rows[0]?.n)).toBe(0);
    const mg = await h.db.query<{ block: string }>(
      `select v.block from factos.supplement_version v join factos.supplement s on s.id = v.supplement_id
        where s.name ilike '%magn%' and v.valid_to is null`,
    );
    expect(mg.rows[0]?.block).toBe("almoco");
    const ch = await h.db.query(
      "select 1 from factos.supplement_change where change_type = 'time'",
    );
    expect(ch.rowCount).toBe(1);
  });

  it("a auditoria usa o canal seed e só nomes de campos", async () => {
    const r = await h.db.query<{ channel: string; fields: string[] }>(
      "select distinct channel, fields from sistema.audit_log",
    );
    expect(new Set(r.rows.map((x) => x.channel))).toEqual(new Set(["seed"]));
    const campos = r.rows.flatMap((x) => x.fields);
    for (const c of campos) expect(c).toMatch(/^[a-z0-9_]+$/);
  });

  it("a segunda execução não faz nada", async () => {
    const antes = await contagens();
    const r = await loadSeed(h.db, data);
    expect(r.status).toBe("already");
    expect(await contagens()).toEqual(antes);
  });

  it("recusa misturar com outro seed", async () => {
    const antes = await contagens();
    await expect(
      loadSeed(h.db, generate({ seed: "outro", anchorDate: "2026-12-14" })),
    ).rejects.toMatchObject({ code: "other_dataset" });
    expect(await contagens()).toEqual(antes);
  });

  it("com o mesmo seed e versão, outra âncora não falha nem altera dados", async () => {
    const antes = await contagens();
    const r = await loadSeed(h.db, generate({ seed: "teste-carga", anchorDate: "2026-12-15" }));
    expect(r.status).toBe("already");
    expect(await contagens()).toEqual(antes);
  });
});

describe("recusa sobre dados que não vêm do seed", () => {
  it("base com dados mas sem seed_run", async () => {
    const t2 = await createMigratedDatabase();
    const h2 = openAppDb(t2.appUrl);
    try {
      await h2.db.query("insert into factos.doctor (name) values ('Dr. Qualquer')");
      await expect(loadSeed(h2.db, data)).rejects.toThrow(/já tem dados/i);
      expect(await contar(h2.db, "arquivo.raw_sync")).toBe(0);
    } finally {
      await h2.pool.end();
      await t2.drop();
    }
  });
});

describe("carga interrompida e concorrência", () => {
  it("dados do gerador sem seed_run: recusa como carga anterior incompleta", async () => {
    const t2 = await createMigratedDatabase();
    const h2 = openAppDb(t2.appUrl);
    try {
      await ingestDoctors(h2.db, { channel: "seed" }, [
        { name: "Dr. Ficticio", specialty: "geral", language: "pt" },
      ]);
      await expect(loadSeed(h2.db, data)).rejects.toThrow(/carga anterior incompleta/i);
      expect(await contar(h2.db, "arquivo.raw_sync")).toBe(0);
    } finally {
      await h2.pool.end();
      await t2.drop();
    }
  });

  it("recusa se outra carga tiver o trancador", async () => {
    const t2 = await createMigratedDatabase();
    const h2 = openAppDb(t2.appUrl);
    const preso = await h2.pool.connect();
    try {
      await preso.query("select pg_advisory_lock($1)", [0x68687365]);
      await expect(loadSeed(h2.db, data)).rejects.toThrow(/carga do seed a correr/i);
      expect(await contar(h2.db, "factos.doctor")).toBe(0);
    } finally {
      await preso.query("select pg_advisory_unlock_all()");
      preso.release();
      await h2.pool.end();
      await t2.drop();
    }
  });
});

describe("cli", () => {
  it("parseArgs lê --seed e --anchor, com valores por omissão", () => {
    expect(parseArgs(["staging", "--seed", "s", "--anchor", "2026-01-02"])).toMatchObject({
      command: "staging",
      seed: "s",
      anchor: "2026-01-02",
    });
    const p = parseArgs(["staging"]);
    expect(p.seed).toBe("health-hub-staging");
    expect(p.anchor).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(parseArgs(["export", "--out", "x.json"]).out).toBe("x.json");
    expect(() => parseArgs(["staging", "--anchor", "ontem"])).toThrow(/YYYY-MM-DD/);
  });

  it("recusa correr em produção, sem tocar na base", async () => {
    const antes = await contagens();
    await expect(
      runStaging({ db: h.db, seed: "x", anchor: "2026-12-14", nodeEnv: "production" }),
    ).rejects.toThrow(/produção/i);
    expect(await contagens()).toEqual(antes);
  });
});
