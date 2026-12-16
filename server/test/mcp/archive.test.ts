// Respostas JSON-RPC são inspecionadas de forma dinâmica: `any` é aceitável só neste ficheiro de teste.
/* eslint-disable @typescript-eslint/no-explicit-any */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { generate } from "../../src/seed/generate.js";
import { loadSeed } from "../../src/seed/load.js";
import { MemoryOriginalStore } from "../../src/store/memory.js";
import { createMigratedDatabase, withClient, type TestDatabase } from "../helpers/db.js";
import { insertDocument, openAppDb } from "../helpers/domain.js";
import { ANCORA, criarCliente, type Cliente } from "../helpers/read-tools.js";
import { randomBytes } from "node:crypto";

const data = generate({ seed: "teste-arquivo", anchorDate: ANCORA });
let tdb: TestDatabase;
let h: ReturnType<typeof openAppDb>;
let cliente: Cliente;
let semStore: Cliente;
const store = new MemoryOriginalStore();

beforeAll(async () => {
  tdb = await createMigratedDatabase();
  h = openAppDb(tdb.appUrl);
  await loadSeed(h.db, data);
  cliente = criarCliente(h.db, undefined, { store });
  semStore = criarCliente(h.db);
}, 120_000);
afterAll(async () => {
  await h.pool.end();
  await tdb.drop();
});

const sc = (r: { body: { result: { structuredContent: any } } }) => r.body.result.structuredContent;
const erro = (r: any) => r.body.result.content[0].text as string;

describe("search_archive", () => {
  it("'PCR cardiologista' e 'hs-CRP' encontram o relatório de cardiologia, com origem", async () => {
    for (const query of ["PCR cardiologista", "hs-CRP"]) {
      const r = await cliente.chamar("search_archive", { query });
      expect(r.body.result.isError, query).toBeFalsy();
      const s = sc(r);
      expect(s.count, query).toBeGreaterThanOrEqual(1);
      const rel = s.results[0];
      expect(rel).toMatchObject({
        kind: "document",
        type: "relatorio_medico",
        status: "confirmed",
        title: "Cardiology consultation report",
      });
      expect(rel.origin).toBe("Dr. Exemplo Cardio (cardiologia)");
      expect(rel.date).toBe("2026-11-18");
      expect(rel.snippet.length).toBeGreaterThan(0);
    }
  });

  it("sinónimos: 'PCR' com especialidade cardiologia e frases naturais encontram o hs-CRP inglês", async () => {
    const a = sc(
      await cliente.chamar("search_archive", { query: "PCR", specialty: "cardiologia" }),
    );
    expect(a.results.map((x: any) => x.type)).toEqual(["relatorio_medico"]);
    expect(a.match).toBe("all");
    const b = sc(
      await cliente.chamar("search_archive", { query: "o que disse o cardiologista sobre a PCR" }),
    );
    expect(b.results[0]).toMatchObject({ type: "relatorio_medico" });
    expect(b.match).toBe("any");
  });

  it("palavras vazias não puxam documentos: texto cheio de 'que', 'a', 'o' fica de fora", async () => {
    const id = await insertDocument(h.db, "ruido.pdf");
    await h.db.query(
      "insert into arquivo.archive_text (document_id, title, body) values ($1, 'Ruido', $2)",
      [id, "o que a o que a de o que o a que e do ".repeat(200)],
    );
    const r = sc(
      await cliente.chamar("search_archive", { query: "o que disse o cardiologista sobre a PCR" }),
    );
    expect(r.results[0]).toMatchObject({ type: "relatorio_medico" });
    expect(r.results.map((x: any) => x.id)).not.toContain(id);
    // Só com palavras vazias a pesquisa continua a funcionar (não rebenta).
    const so = await cliente.chamar("search_archive", { query: "o que" });
    expect(so.body.result.isError).toBeFalsy();
  });

  it("negação: termos com - excluem; nunca alargam; só exclusões é erro", async () => {
    expect(sc(await cliente.chamar("search_archive", { query: "hs-CRP -zzzz" })).count).toBe(1);
    expect(sc(await cliente.chamar("search_archive", { query: "hs-CRP -cardiologia" })).count).toBe(
      0,
    );
    const any = sc(await cliente.chamar("search_archive", { query: "hs-CRP tensao -cardiologia" }));
    expect(any.results.every((x: any) => x.type !== "relatorio_medico")).toBe(true);
    const so = await cliente.chamar("search_archive", { query: "-colesterol" });
    expect(so.body.result.isError).toBe(true);
  });

  it("match: any quando nenhum documento tem todos os termos", async () => {
    const r = sc(await cliente.chamar("search_archive", { query: "hs-CRP astronomia" }));
    expect(r).toMatchObject({ match: "any", count: 1 });
    expect(sc(await cliente.chamar("search_archive", { query: "hs-CRP" })).match).toBe("all");
  });

  it("snippet_source: texto do documento ou resumo gerado (com prefixo)", async () => {
    const hs = sc(await cliente.chamar("search_archive", { query: "hs-CRP" }));
    expect(hs.results[0].snippet_source).toBe("texto");
    expect(hs.results[0].via).toBe("texto");
    const id = await insertDocument(h.db, "so-resumo.pdf");
    await h.db.query(
      "insert into arquivo.archive_text (document_id, title, summary_pt, body) values ($1, 'T', 'zebra amarela', 'conteudo diferente')",
      [id],
    );
    const z = sc(await cliente.chamar("search_archive", { query: "zebra" }));
    expect(z.results[0].snippet_source).toBe("resumo");
    expect(z.results[0].snippet).toMatch(/^Resumo \(gerado a partir do documento\): zebra/);
  });

  it("ignora acentos: 'tensao' encontra a nota; origem é a nota criada na conversa", async () => {
    const r = await cliente.chamar("search_archive", { query: "tensao" });
    const s = sc(r);
    const nota = s.results.find((x: any) => x.kind === "note");
    expect(nota).toBeDefined();
    expect(nota.origin).toMatch(/nota criada na conversa/);
    expect(nota.type).toBe("nota");
    expect(nota.status).toBeNull();
  });

  it("filtros: tipo, médico, especialidade e datas", async () => {
    const soNotas = sc(await cliente.chamar("search_archive", { query: "tensao", type: "nota" }));
    expect(soNotas.results.every((x: any) => x.kind === "note")).toBe(true);
    const medico = sc(await cliente.chamar("search_archive", { query: "tensao", doctor: "geral" }));
    expect(medico.results.map((x: any) => x.kind)).toEqual(["note"]);
    expect(medico.results[0].origin).toContain("Dra. Exemplo Geral");
    const esp = sc(
      await cliente.chamar("search_archive", { query: "LDL", specialty: "cardiologia" }),
    );
    expect(esp.results.map((x: any) => x.type)).toEqual(["relatorio_medico"]);
    const fora = sc(
      await cliente.chamar("search_archive", {
        query: "LDL",
        from: "2026-12-01",
        to: "2026-12-14",
      }),
    );
    expect(fora.count).toBe(0);
    const tipo = sc(
      await cliente.chamar("search_archive", { query: "LDL", type: "relatorio_medico" }),
    );
    expect(tipo.count).toBe(1);
  });

  it("sem resultados: guarda a pesquisa em sistema.search_miss (texto e filtros)", async () => {
    const r = await cliente.chamar("search_archive", {
      query: "xyzzy inexistente",
      type: "nota",
    });
    expect(sc(r)).toMatchObject({ count: 0, results: [] });
    await withClient(tdb.ownerUrl, async (c) => {
      const m = await c.query(
        "select query, filters from sistema.search_miss where query = 'xyzzy inexistente'",
      );
      expect(m.rows).toHaveLength(1);
      expect(m.rows[0].filters).toMatchObject({ type: "nota" });
    });
  });

  it("validação: limit máximo 10, query obrigatória, from <= to", async () => {
    const a = await cliente.chamar("search_archive", { query: "x", limit: 11 });
    expect(a.body.result.isError).toBe(true);
    expect(erro(a)).toMatch(/limit/);
    expect((await cliente.chamar("search_archive", { query: " " })).body.result.isError).toBe(true);
    const c = await cliente.chamar("search_archive", {
      query: "x",
      from: "2026-02-01",
      to: "2026-01-01",
    });
    expect(c.body.result.isError).toBe(true);
  });

  it("QR7: responde em menos de 2 s com o seed carregado", async () => {
    const t0 = Date.now();
    await cliente.chamar("search_archive", { query: "PCR cardiologista" });
    expect(Date.now() - t0).toBeLessThan(2000);
  });
});

describe("list_documents", () => {
  it("lista documentos e notas, com marcadores e fora da referência", async () => {
    const s = sc(await cliente.chamar("list_documents", {}));
    const docs = s.documents.filter((d: any) => d.kind === "document" && d.status === "confirmed");
    const notas = s.documents.filter((d: any) => d.kind === "note");
    expect(docs).toHaveLength(3);
    expect(notas).toHaveLength(2);
    const analise = docs.find((d: any) => d.date === "2026-11-30");
    expect(analise).toMatchObject({
      type: "analises",
      status: "confirmed",
      origin: "Laboratório Exemplo",
      out_of_range_count: 2,
    });
    expect(analise.marker_count).toBeGreaterThan(5);
    expect(s.count).toBeGreaterThanOrEqual(5);
  });

  it("filtros: tipo, estado e datas", async () => {
    const a = sc(await cliente.chamar("list_documents", { type: "analises" }));
    expect(a.documents).toHaveLength(2);
    const n = sc(await cliente.chamar("list_documents", { type: "nota" }));
    expect(n.documents.every((d: any) => d.kind === "note")).toBe(true);
    const e = sc(await cliente.chamar("list_documents", { status: "pending" }));
    expect(e.count).toBe(0);
    const d = sc(await cliente.chamar("list_documents", { from: "2026-11-01", to: "2026-11-30" }));
    expect(d.documents.filter((x: any) => x.kind === "document")).toHaveLength(2);
  });

  it("pendente: contagens vêm das flags da leitura, com markers_source extraidos", async () => {
    const id = await insertDocument(h.db, "pend-flags.pdf");
    await h.db.query(
      "insert into factos.document_status (document_id, status, doc_type, doc_date, flags) values ($1, 'pending', 'analises', '2026-12-10', $2::jsonb)",
      [id, JSON.stringify({ marker_count: 12, out_of_range_count: 3 })],
    );
    const s = sc(await cliente.chamar("list_documents", { status: "pending" }));
    const d = s.documents.find((x: any) => x.id === id);
    expect(d).toMatchObject({
      marker_count: 12,
      out_of_range_count: 3,
      markers_source: "extraidos",
    });
    const conf = sc(await cliente.chamar("list_documents", { type: "relatorio_medico" }));
    expect(conf.documents[0]).toMatchObject({ markers_source: "confirmados", marker_count: 1 });
    const nota = sc(await cliente.chamar("list_documents", { type: "nota" }));
    expect(nota.documents[0].markers_source).toBeNull();
  });

  it("lotes: as páginas secundárias ficam escondidas e a principal traz o número de páginas", async () => {
    const principal = await insertDocument(h.db, "lote-1.jpg");
    const batch = "11111111-1111-4111-8111-111111111111";
    await h.db.query("select 1");
    const sec = await h.db.query<any>(
      `insert into arquivo.document (sha256, storage_driver, filename, origin, batch_id, batch_primary_id)
       values ($1, 'seed', 'lote-2.jpg', 'seed', $2, $3) returning id`,
      ["a".repeat(64), batch, principal],
    );
    await h.db.query(
      `insert into factos.document_status (document_id, status, page_count) values ($1, 'unread', 2)`,
      [principal],
    );
    const s = sc(await cliente.chamar("list_documents", { status: "unread" }));
    expect(s.documents.map((d: any) => d.id)).toEqual([principal]);
    expect(s.documents[0].page_count).toBe(2);
    expect(sec.rows[0].id).not.toBe(principal);
  });
});

describe("get_document", () => {
  it("documento confirmado: metadados, flags, marcadores e texto, nunca o binário", async () => {
    const lista = sc(await cliente.chamar("list_documents", { type: "relatorio_medico" }));
    const id = lista.documents[0].id;
    const s = sc(await cliente.chamar("get_document", { id }));
    expect(s).toMatchObject({
      id,
      kind: "document",
      type: "relatorio_medico",
      status: "confirmed",
      markers_source: "confirmados",
      text_page: 1,
      text_pages: 1,
      origin: "Dr. Exemplo Cardio (cardiologia)",
    });
    expect(s.flags).toEqual({});
    expect(s.markers.map((m: any) => m.marker)).toEqual(["hs_crp"]);
    expect(s.text).toContain("hs-CRP");
    expect(JSON.stringify(s)).not.toMatch(/content_base64/);
  });

  it("texto longo: blocos de 8 000 caracteres, página fora do intervalo dá erro", async () => {
    const id = await insertDocument(h.db, "longo.pdf");
    await h.db.query(
      "insert into arquivo.archive_text (document_id, title, body) values ($1, 'Longo', $2)",
      [id, "palavra ".repeat(2500)],
    );
    const p1 = sc(await cliente.chamar("get_document", { id }));
    expect(p1.text_pages).toBe(3);
    expect(p1.text).toHaveLength(8000);
    const p3 = sc(await cliente.chamar("get_document", { id, page: 3 }));
    expect(p3.text_page).toBe(3);
    expect(p3.text.length).toBe(20000 - 16000);
    const mau = await cliente.chamar("get_document", { id, page: 4 });
    const emo = await insertDocument(h.db, "emoji.pdf");
    await h.db.query(
      "insert into arquivo.archive_text (document_id, title, body) values ($1, 'E', $2)",
      [emo, "😀".repeat(8001)],
    );
    const e1 = sc(await cliente.chamar("get_document", { id: emo }));
    expect(e1.text_pages).toBe(2);
    expect(Array.from(e1.text)).toHaveLength(8000);
    expect(sc(await cliente.chamar("get_document", { id: emo, page: 2 })).text).toBe("😀");
    expect(mau.body.result.isError).toBe(true);
    expect(erro(mau)).toMatch(/página/i);
  });

  it("documento pendente mostra os marcadores extraídos, marcados como por confirmar", async () => {
    const id = await insertDocument(h.db, "pendente.pdf");
    const raw = {
      doc_date: "2026-12-01",
      lab: "Lab X",
      doc_type: "analises",
      markers: [{ marker: "tsh", value: 2.1, unit: "mIU/L", collected_on: "2026-12-01" }],
    };
    await h.db.query(
      "insert into arquivo.document_extraction (document_id, model, prompt_version, raw) values ($1, 'm', 'p', $2::jsonb)",
      [id, JSON.stringify(raw)],
    );
    await h.db.query(
      "insert into factos.document_status (document_id, status, doc_type, doc_date, lab, flags) values ($1, 'pending', 'analises', '2026-12-01', 'Lab X', $2::jsonb)",
      [id, JSON.stringify({ low_confidence: true })],
    );
    const s = sc(await cliente.chamar("get_document", { id }));
    expect(s).toMatchObject({ status: "pending", markers_source: "extraidos_por_confirmar" });
    expect(s.flags).toEqual({ low_confidence: true });
    expect(s.markers).toHaveLength(1);
    expect(s.markers[0]).toMatchObject({ marker: "tsh", value: 2.1 });
  });

  it("nota: devolve o texto e a origem; id desconhecido dá NOT_FOUND em português", async () => {
    const lista = sc(await cliente.chamar("list_documents", { type: "nota" }));
    const s = sc(await cliente.chamar("get_document", { id: lista.documents[0].id }));
    expect(s.kind).toBe("note");
    expect(s.origin).toMatch(/nota criada na conversa/);
    expect(s.text.length).toBeGreaterThan(10);
    const r = await cliente.chamar("get_document", { id: "22222222-2222-4222-8222-222222222222" });
    expect(r.body.result.isError).toBe(true);
    expect(erro(r)).toMatch(/não encontrado/i);
  });
});

describe("get_document_link", () => {
  it("documento do seed (sem ficheiro): available false com mensagem em português", async () => {
    const lista = sc(await cliente.chamar("list_documents", { type: "analises" }));
    const r = await cliente.chamar("get_document_link", { id: lista.documents[0].id });
    expect(r.body.result.isError).toBeFalsy();
    const s = sc(r);
    expect(s).toMatchObject({ available: false, url: null });
    expect(s.message_pt).toMatch(/ficheiro/i);
  });

  it("documento guardado: devolve a ligação do armazenamento; sem store: indisponível", async () => {
    const up = await cliente.chamar("upload_document", {
      filename: "f.jpg",
      mime_type: "image/jpeg",
      content_base64: Buffer.from([0xff, 0xd8, 0xff, 0xe0, ...randomBytes(32)]).toString("base64"),
    });
    const id = sc(up).document_id;
    const s = sc(await cliente.chamar("get_document_link", { id }));
    expect(s.available).toBe(true);
    expect(s.url).toMatch(/^memory:\/\//);
    const s2 = sc(await semStore.chamar("get_document_link", { id }));
    expect(s2.available).toBe(false);
    const nota = sc(await cliente.chamar("list_documents", { type: "nota" })).documents[0].id;
    expect(sc(await cliente.chamar("get_document_link", { id: nota })).available).toBe(false);
    const x = await cliente.chamar("get_document_link", {
      id: "22222222-2222-4222-8222-222222222222",
    });
    expect(x.body.result.isError).toBe(true);
  });
});
