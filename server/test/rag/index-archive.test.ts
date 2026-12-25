import type pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Db } from "../../src/db/db.js";
import { INDEX_LOCK_KEY, indexArchive } from "../../src/domain/rag/index-archive.js";
import { EmbeddingsError } from "../../src/embeddings/embedder.js";
import { FakeEmbedder } from "../../src/embeddings/fake.js";
import { runJobs } from "../../src/jobs.js";
import { createMigratedDatabase, withClient, type TestDatabase } from "../helpers/db.js";
import { AGORA, insertDocument, openAppDb } from "../helpers/domain.js";

const bases: TestDatabase[] = [];
const pools: pg.Pool[] = [];
async function fresh(): Promise<{ db: Db; base: TestDatabase }> {
  const base = await createMigratedDatabase();
  bases.push(base);
  const { db, pool } = openAppDb(base.appUrl);
  pools.push(pool);
  return { db, base };
}
afterAll(async () => {
  await Promise.all(pools.map((p) => p.end()));
  await Promise.all(bases.map((b) => b.drop()));
});

const uuid = async (db: Db, sql: string, params: unknown[] = []) =>
  ((await db.query<{ id: string }>(sql, params)).rows[0] as { id: string }).id;

const novaNota = (db: Db) => uuid(db, "insert into arquivo.note (text) values ('x') returning id");

async function textoNota(db: Db, noteId: string, body: string, title = "Nota"): Promise<string> {
  return uuid(
    db,
    "insert into arquivo.archive_text (note_id, title, body) values ($1, $2, $3) returning id",
    [noteId, title, body],
  );
}
async function textoDocumento(
  db: Db,
  docId: string,
  o: { title: string; body: string; summary?: string },
): Promise<string> {
  return uuid(
    db,
    `insert into arquivo.archive_text (document_id, title, summary_pt, body)
     values ($1, $2, $3, $4) returning id`,
    [docId, o.title, o.summary ?? null, o.body],
  );
}
const chunks = async (db: Db) =>
  (
    await db.query<{
      archive_text_id: string;
      note_id: string | null;
      document_id: string | null;
      ordinal: number;
      content: string;
      model: string;
      dims: number;
    }>(
      `select archive_text_id, note_id, document_id, ordinal, content, model,
              vector_dims(embedding) as dims
         from derivados.archive_chunk order by created_at, ordinal`,
    )
  ).rows;

describe("indexArchive", () => {
  let db: Db;
  beforeAll(async () => {
    db = (await fresh()).db;
  });

  it("indexa nota, relatório e análises; análises só com o resumo", async () => {
    const e = new FakeEmbedder();
    const nota = await novaNota(db);
    await textoNota(db, nota, "Glicina antes de deitar ajuda a dormir.");
    const doctor = await uuid(
      db,
      "insert into factos.doctor (name, specialty) values ('Dr. Ficticio Exemplo', 'cardiologia') returning id",
    );
    const rel = await insertDocument(db, "relatorio.pdf");
    await db.query(
      "insert into factos.document_status (document_id, status, doc_type, doc_date, doctor_id) values ($1, 'confirmed', 'relatorio_medico', '2026-03-10', $2)",
      [rel, doctor],
    );
    await textoDocumento(db, rel, { title: "Consulta", body: "Tensão arterial controlada." });
    const lab = await insertDocument(db, "lab.pdf");
    await db.query(
      "insert into factos.document_status (document_id, status, doc_type, doc_date) values ($1, 'confirmed', 'analises', '2026-04-01')",
      [lab],
    );
    await textoDocumento(db, lab, {
      title: "Análises de abril",
      summary: "Rotina sem alterações.",
      body: "LDL 187 mg/dL",
    });

    const r = await indexArchive({ db, embedder: e });
    expect(r).toEqual({ status: "done", texts: 3, chunks: 3, failed: 0, more: false });
    const c = await chunks(db);
    expect(c).toHaveLength(3);
    expect(c.every((x) => x.model === "fake-hash-256" && x.dims === 256 && x.ordinal === 0)).toBe(
      true,
    );
    const doRel = c.find((x) => x.document_id === rel);
    expect(doRel?.content).toContain("Título: Consulta");
    expect(doRel?.content).toContain("Data: 2026-03-10");
    expect(doRel?.content).toContain("Médico: Dr. Ficticio Exemplo");
    expect(doRel?.content).toContain("Especialidade: cardiologia");
    expect(doRel?.content).toContain("Tipo: relatorio_medico");
    expect(doRel?.content).toContain("Tensão arterial controlada.");
    const doLab = c.find((x) => x.document_id === lab);
    expect(doLab?.content).toContain("Rotina sem alterações.");
    expect(doLab?.content).not.toContain("187");
    expect(c.find((x) => x.note_id === nota)?.content).toContain("Tipo: nota");
    // os embeddings pedidos foram de documento
    expect(e.calls.every((x) => x.kind === "document")).toBe(true);
  });

  it("é idempotente: voltar a correr não faz nada nem chama o embedder", async () => {
    const e = new FakeEmbedder();
    const antes = await chunks(db);
    const r = await indexArchive({ db, embedder: e });
    expect(r).toEqual({ status: "done", texts: 0, chunks: 0, failed: 0, more: false });
    expect(e.calls).toHaveLength(0);
    expect(await chunks(db)).toEqual(antes);
  });

  it("uma versão nova do texto substitui os pedaços da antiga", async () => {
    const e = new FakeEmbedder();
    const nota = await novaNota(db);
    const v1 = await textoNota(db, nota, "primeira versão da nota");
    await indexArchive({ db, embedder: e });
    const v2 = await textoNota(db, nota, "segunda versão da nota, corrigida");
    const r = await indexArchive({ db, embedder: e });
    expect(r.texts).toBe(1);
    const c = (await chunks(db)).filter((x) => x.note_id === nota);
    expect(c).toHaveLength(1);
    expect(c[0]?.archive_text_id).toBe(v2);
    expect(c[0]?.content).toContain("segunda versão");
    expect(c.some((x) => x.archive_text_id === v1)).toBe(false);
  });

  it("outro modelo indexa os seus pedaços sem apagar os do primeiro", async () => {
    const nota = await novaNota(db);
    await textoNota(db, nota, "nota para trocar de modelo");
    await indexArchive({ db, embedder: new FakeEmbedder() });
    const outro = Object.assign(new FakeEmbedder(), { model: "fake-outro" });
    const r = await indexArchive({ db, embedder: outro });
    expect(r.texts).toBeGreaterThan(0);
    const c = (await chunks(db)).filter((x) => x.note_id === nota);
    expect(c.map((x) => x.model).sort()).toEqual(["fake-hash-256", "fake-outro"]);
  });

  it("reindexar só apaga os pedaços do mesmo modelo", async () => {
    const { db: d } = await fresh();
    const nota = await novaNota(d);
    const v1 = await textoNota(d, nota, "versão um");
    const a = new FakeEmbedder();
    const b = Object.assign(new FakeEmbedder(), { model: "fake-b" });
    await indexArchive({ db: d, embedder: a });
    await indexArchive({ db: d, embedder: b });
    expect((await chunks(d)).map((x) => x.model).sort()).toEqual(["fake-b", "fake-hash-256"]);
    const v2 = await textoNota(d, nota, "versão dois");
    await indexArchive({ db: d, embedder: a });
    const c = await chunks(d);
    // o modelo a passou para a versão nova; os pedaços do modelo b (versão antiga) ficam
    expect(c.find((x) => x.model === "fake-hash-256")?.archive_text_id).toBe(v2);
    expect(c.find((x) => x.model === "fake-b")?.archive_text_id).toBe(v1);
    await indexArchive({ db: d, embedder: b });
    expect((await chunks(d)).map((x) => x.archive_text_id)).toEqual([v2, v2]);
  });

  it("um texto longo dá vários pedaços com ordinais seguidos", async () => {
    const doc = await insertDocument(db, "carta.pdf");
    const body = Array.from(
      { length: 10 },
      (_, i) => `Parágrafo ${i} ` + "palavra ".repeat(150),
    ).join("\n\n");
    await textoDocumento(db, doc, { title: "Carta longa", body });
    await indexArchive({ db, embedder: new FakeEmbedder() });
    const c = (await chunks(db)).filter((x) => x.document_id === doc);
    expect(c.length).toBeGreaterThan(2);
    expect(c.map((x) => x.ordinal)).toEqual(c.map((_, i) => i));
  });

  it("a auditoria só leva os nomes dos campos, nunca texto", async () => {
    const r = await db.query<{ fields: string[]; action: string }>(
      "select action, fields from sistema.audit_log where action = 'index_archive_text' limit 1",
    );
    expect(r.rows[0]?.fields).toEqual(["content", "embedding"]);
  });

  it("para antes do lote seguinte quando shouldStop é verdadeiro", async () => {
    const { db: d2 } = await fresh();
    for (let i = 0; i < 3; i++) await textoNota(d2, await novaNota(d2), `nota ${i}`);
    const e = new FakeEmbedder();
    const r = await indexArchive({
      db: d2,
      embedder: e,
      batchSize: 2,
      shouldStop: () => e.calls.length >= 2, // a 1.ª chamada é a sonda
    });
    // 3 pedaços, lotes de 2: só o primeiro lote correu, por isso só se grava o que ficou completo
    expect(e.calls.map((c) => c.count)).toEqual([1, 2]);
    expect(r.texts).toBe(2);
    expect(r.more).toBe(true);
    const r2 = await indexArchive({ db: d2, embedder: e });
    expect(r2.texts).toBe(1);
    expect(r2.more).toBe(false);
  });
});

describe("indexArchive: robustez", () => {
  const falhas = async (db: Db) =>
    (
      await db.query<{ error_code: string; attempts: number }>(
        "select error_code, attempts from derivados.archive_chunk_failure order by last_at",
      )
    ).rows;

  it("nota vazia: registada como vazia, não bloqueia os outros textos", async () => {
    const { db: d } = await fresh();
    await textoNota(d, await novaNota(d), "   ");
    await textoNota(d, await novaNota(d), "nota normal");
    const r = await indexArchive({ db: d, embedder: new FakeEmbedder() });
    expect(r).toMatchObject({ texts: 1, chunks: 1, failed: 1 });
    expect(await falhas(d)).toEqual([{ error_code: "empty_text", attempts: 3 }]);
    const e = new FakeEmbedder();
    expect(await indexArchive({ db: d, embedder: e })).toMatchObject({ texts: 0, failed: 0 });
    expect(e.calls).toHaveLength(0);
  });

  it("um texto que faz o embedder falhar não bloqueia os outros; tenta 3 vezes e desiste", async () => {
    const { db: d } = await fresh();
    await textoNota(d, await novaNota(d), "antes");
    await textoNota(d, await novaNota(d), "VENENO");
    await textoNota(d, await novaNota(d), "depois");
    const mau = new FakeEmbedder();
    const orig = mau.embed.bind(mau);
    mau.embed = (t, k) =>
      t.some((x) => x.includes("VENENO")) ? Promise.reject(new Error("falhou")) : orig(t, k);
    const r = await indexArchive({ db: d, embedder: mau });
    expect(r).toMatchObject({ texts: 2, chunks: 2, failed: 1 });
    const c = await chunks(d);
    expect(c.map((x) => x.content).join("")).not.toContain("VENENO");
    expect(await falhas(d)).toEqual([{ error_code: "Error", attempts: 1 }]);
    await indexArchive({ db: d, embedder: mau });
    await indexArchive({ db: d, embedder: mau });
    expect(await falhas(d)).toEqual([{ error_code: "Error", attempts: 3 }]);
    const antes = mau.calls.length;
    const r4 = await indexArchive({ db: d, embedder: mau });
    expect(r4).toMatchObject({ texts: 0, failed: 0 });
    expect(mau.calls.length).toBe(antes);
  });

  it("resposta com o número errado de vetores falha com código estável (EmbeddingsError)", async () => {
    const { db: d } = await fresh();
    await textoNota(d, await novaNota(d), "normal");
    await textoNota(d, await novaNota(d), "VENENO");
    const e = new FakeEmbedder();
    const orig = e.embed.bind(e);
    e.embed = async (t, k) => (t.some((x) => x.includes("VENENO")) ? [] : orig(t, k));
    const r = await indexArchive({ db: d, embedder: e });
    expect(r).toMatchObject({ status: "done", texts: 1, failed: 1 });
    expect(await falhas(d)).toEqual([{ error_code: "embeddings_bad_response", attempts: 1 }]);
  });

  it("embedder que falha sempre: unavailable, nenhuma falha por texto, e recupera depois", async () => {
    const { db: d } = await fresh();
    for (let i = 0; i < 3; i++) await textoNota(d, await novaNota(d), `nota ${i}`);
    const mau = new FakeEmbedder();
    mau.embed = () => Promise.reject(new EmbeddingsError("embeddings_auth"));
    for (let i = 0; i < 5; i++) {
      const r = await indexArchive({ db: d, embedder: mau });
      expect(r).toMatchObject({ status: "unavailable", error_code: "embeddings_auth", texts: 0 });
    }
    expect(await falhas(d)).toEqual([]);
    const bom = new FakeEmbedder();
    expect(await indexArchive({ db: d, embedder: bom })).toMatchObject({
      status: "done",
      texts: 3,
      failed: 0,
    });
    expect(await chunks(d)).toHaveLength(3);
  });

  it("um embedder que falha só depois da sonda, sem nenhum texto indexado, não grava falhas", async () => {
    const { db: d } = await fresh();
    await textoNota(d, await novaNota(d), "nota");
    const e = new FakeEmbedder();
    const orig = e.embed.bind(e);
    e.embed = (t, k) =>
      t.length === 1 && t[0] === "ping" && e.calls.length === 0
        ? orig(t, k)
        : Promise.reject(new EmbeddingsError("embeddings_timeout"));
    const r = await indexArchive({ db: d, embedder: e });
    expect(r).toMatchObject({ status: "unavailable", error_code: "embeddings_timeout" });
    expect(await falhas(d)).toEqual([]);
  });

  it("um único texto envenenado, com o embedder saudável, conta como falha do texto", async () => {
    const { db: d } = await fresh();
    await textoNota(d, await novaNota(d), "VENENO");
    const mau = new FakeEmbedder();
    const orig = mau.embed.bind(mau);
    mau.embed = (t, k) =>
      t.some((x) => x.includes("VENENO")) ? Promise.reject(new Error("falhou")) : orig(t, k);
    const r = await indexArchive({ db: d, embedder: mau });
    expect(r).toMatchObject({ status: "done", texts: 0, failed: 1 });
    expect(await falhas(d)).toEqual([{ error_code: "Error", attempts: 1 }]);
  });

  it("as falhas expiram ao fim de 7 dias: o texto volta a ser tentado", async () => {
    const { db: d, base } = await fresh();
    await textoNota(d, await novaNota(d), "bom");
    await textoNota(d, await novaNota(d), "VENENO");
    const mau = new FakeEmbedder();
    const orig = mau.embed.bind(mau);
    mau.embed = (t, k) =>
      t.some((x) => x.includes("VENENO")) ? Promise.reject(new Error("falhou")) : orig(t, k);
    for (let i = 0; i < 3; i++) await indexArchive({ db: d, embedder: mau });
    expect(await falhas(d)).toEqual([{ error_code: "Error", attempts: 3 }]);
    const antes = mau.calls.length;
    await indexArchive({ db: d, embedder: mau });
    expect(mau.calls.length).toBe(antes); // bloqueado
    await withClient(base.ownerUrl, (c) =>
      c.query("update derivados.archive_chunk_failure set last_at = now() - interval '8 days'"),
    );
    const bom = new FakeEmbedder();
    expect(await indexArchive({ db: d, embedder: bom })).toMatchObject({ texts: 1, failed: 0 });
    expect(await falhas(d)).toEqual([{ error_code: "Error", attempts: 3 }]); // linha antiga, sem efeito
    expect(await chunks(d)).toHaveLength(2);
  });

  it("falha depois de expirada recomeça a contar em 1", async () => {
    const { db: d, base } = await fresh();
    await textoNota(d, await novaNota(d), "bom");
    await textoNota(d, await novaNota(d), "VENENO");
    const mau = new FakeEmbedder();
    const orig = mau.embed.bind(mau);
    mau.embed = (t, k) =>
      t.some((x) => x.includes("VENENO")) ? Promise.reject(new Error("falhou")) : orig(t, k);
    for (let i = 0; i < 3; i++) await indexArchive({ db: d, embedder: mau });
    await withClient(base.ownerUrl, (c) =>
      c.query("update derivados.archive_chunk_failure set last_at = now() - interval '8 days'"),
    );
    const r = await indexArchive({ db: d, embedder: mau });
    expect(r).toMatchObject({ texts: 0, failed: 1 });
    expect(await falhas(d)).toEqual([{ error_code: "Error", attempts: 1 }]);
  });

  it("grava texto a texto: uma falha mais tarde mantém os pedaços já gravados", async () => {
    const { db: d } = await fresh();
    const primeiro = await novaNota(d);
    await textoNota(d, primeiro, "primeiro");
    await textoNota(d, await novaNota(d), "segundo");
    // O terceiro falha ao gravar (embedding inválido): os dois primeiros já estão na base.
    await textoNota(d, await novaNota(d), "terceiro");
    const e = new FakeEmbedder();
    const orig = e.embed.bind(e);
    e.embed = async (t, k) => {
      const r = await orig(t, k);
      return r.map((v, i) => (t[i]?.includes("terceiro") ? v.map(() => Number.NaN) : v));
    };
    const r = await indexArchive({ db: d, embedder: e });
    expect(r).toMatchObject({ texts: 2, chunks: 2, failed: 1 });
    expect(await chunks(d)).toHaveLength(2);
    expect((await falhas(d))[0]?.attempts).toBe(1);
  });
});

describe("indexArchive: limite e lock", () => {
  it("no máximo 200 pedaços por execução", async () => {
    const { db: d } = await fresh();
    for (let i = 0; i < 205; i++) await textoNota(d, await novaNota(d), `nota número ${i}`);
    const e = new FakeEmbedder();
    const a = await indexArchive({ db: d, embedder: e });
    expect(a).toEqual({ status: "done", texts: 200, chunks: 200, failed: 0, more: true });
    expect(e.calls.map((c) => c.count)).toEqual([1, 32, 32, 32, 32, 32, 32, 8]); // sonda + lotes
    const b = await indexArchive({ db: d, embedder: e });
    expect(b).toEqual({ status: "done", texts: 5, chunks: 5, failed: 0, more: false });
    expect(await chunks(d)).toHaveLength(205);
  }, 120_000);

  it("com o lock ocupado por outra sessão não faz nada; depois do lock, corre", async () => {
    const { db: d, base } = await fresh();
    await textoNota(d, await novaNota(d), "nota");
    const e = new FakeEmbedder();
    await withClient(base.ownerUrl, async (c) => {
      await c.query("select pg_advisory_lock($1)", [INDEX_LOCK_KEY]);
      const r = await indexArchive({ db: d, embedder: e });
      expect(r).toEqual({ status: "locked", texts: 0, chunks: 0, failed: 0, more: false });
      expect(e.calls).toHaveLength(0);
      await c.query("select pg_advisory_unlock($1)", [INDEX_LOCK_KEY]);
    });
    expect((await indexArchive({ db: d, embedder: e })).chunks).toBe(1);
    // o lock é libertado no fim: uma terceira execução também entra
    expect((await indexArchive({ db: d, embedder: e })).status).toBe("done");
  });

  it("duas execuções em paralelo: uma indexa, a outra vê o lock (ou nada por fazer)", async () => {
    const { db: d } = await fresh();
    for (let i = 0; i < 5; i++) await textoNota(d, await novaNota(d), `nota ${i}`);
    const lento = new FakeEmbedder();
    const orig = lento.embed.bind(lento);
    lento.embed = async (t, k) => {
      await new Promise((r) => setTimeout(r, 300));
      return orig(t, k);
    };
    const [a, b] = await Promise.all([
      indexArchive({ db: d, embedder: lento }),
      indexArchive({ db: d, embedder: lento }),
    ]);
    expect([a.status, b.status].sort()).toEqual(["done", "locked"]);
    expect(await chunks(d)).toHaveLength(5);
  });
});

describe("job index_archive", () => {
  const tabela = async (db: Db) =>
    (
      await db.query<{ status: string; error_code: string | null }>(
        "select status, error_code from sistema.job_run where job = 'index_archive' order by created_at",
      )
    ).rows;

  it("sem 'rag' nas dependências não corre nem deixa rasto", async () => {
    const { db } = await fresh();
    const r = await runJobs(db, AGORA, { reader: null });
    expect(r.map((x) => x.job)).not.toContain("index_archive");
    expect(await tabela(db)).toEqual([]);
  });

  it("ligado mas sem embedder: skipped/not_configured, uma vez por dia", async () => {
    const { db } = await fresh();
    const a = await runJobs(db, AGORA, { reader: null, rag: null });
    await runJobs(db, new Date(AGORA.getTime() + 15 * 60_000), { reader: null, rag: null });
    expect(a).toContainEqual({ job: "index_archive", result: "skipped" });
    expect(await tabela(db)).toEqual([{ status: "skipped", error_code: "not_configured" }]);
  });

  it("recorrente: indexa em todas as janelas, só deixa 'ok' quando indexou", async () => {
    const { db } = await fresh();
    const rag = { embedder: new FakeEmbedder() };
    await textoNota(db, await novaNota(db), "primeira");
    const a = await runJobs(db, AGORA, { reader: null, rag });
    expect(a).toContainEqual({ job: "index_archive", result: "ok" });
    expect(await tabela(db)).toEqual([{ status: "ok", error_code: null }]);
    await runJobs(db, new Date(AGORA.getTime() + 15 * 60_000), { reader: null, rag });
    expect(await tabela(db)).toHaveLength(1); // janela sem nada para indexar: sem linha nova
    await textoNota(db, await novaNota(db), "segunda");
    await runJobs(db, new Date(AGORA.getTime() + 30 * 60_000), { reader: null, rag });
    expect(await tabela(db)).toHaveLength(2); // novo 'ok' no mesmo dia: não é bloqueado
    expect(await chunks(db)).toHaveLength(2);
  });

  it("com menos de 2 minutos de orçamento não começa (waiting)", async () => {
    const { db } = await fresh();
    await textoNota(db, await novaNota(db), "nota");
    const rag = { embedder: new FakeEmbedder() };
    const r = await runJobs(db, AGORA, { reader: null, rag, deadline: Date.now() + 60_000 });
    expect(r).toContainEqual({ job: "index_archive", result: "waiting" });
    expect(await chunks(db)).toHaveLength(0);
    const ok = await runJobs(db, AGORA, { reader: null, rag, deadline: Date.now() + 10 * 60_000 });
    expect(ok).toContainEqual({ job: "index_archive", result: "ok" });
  });

  it("um texto que falha deixa a janela com erro (só código), sem texto nem relançar", async () => {
    const { db } = await fresh();
    await textoNota(db, await novaNota(db), "segredo clínico");
    const mau = new FakeEmbedder();
    const orig = mau.embed.bind(mau);
    mau.embed = (t, k) =>
      t.some((x) => x.includes("segredo")) ? Promise.reject(new Error("falhou")) : orig(t, k);
    await runJobs(db, AGORA, { reader: null, rag: { embedder: mau } });
    const t = await tabela(db);
    expect(t).toHaveLength(1);
    expect(t[0]).toEqual({ status: "error", error_code: "index_text_failed" });
  });

  it("embedder inutilizável: skipped/not_configured, uma linha por dia, sem falhas por texto", async () => {
    const { db } = await fresh();
    await textoNota(db, await novaNota(db), "segredo clínico");
    const mau = new FakeEmbedder();
    mau.embed = () => Promise.reject(new EmbeddingsError("embeddings_api_error"));
    for (let i = 0; i < 3; i++) {
      const r = await runJobs(db, new Date(AGORA.getTime() + i * 15 * 60_000), {
        reader: null,
        rag: { embedder: mau },
      });
      expect(r).toContainEqual({ job: "index_archive", result: "skipped" });
    }
    expect(await tabela(db)).toEqual([{ status: "skipped", error_code: "not_configured" }]);
    expect(
      Number(
        (
          await db.query<{ n: string }>(
            "select count(*)::text as n from derivados.archive_chunk_failure",
          )
        ).rows[0]?.n,
      ),
    ).toBe(0);
  });
});
