// Respostas JSON-RPC são inspecionadas de forma dinâmica: `any` é aceitável só neste ficheiro de teste.
/* eslint-disable @typescript-eslint/no-explicit-any */
// Nível: integração (Postgres real, servidor MCP em memória). Correções C1 e C3 da revisão de
// código de 21/12/2026 (docs/specs/revisao-codigo-correcoes.md). Base própria: não mexe nas
// contagens dos testes do seed em archive.test.ts.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createMigratedDatabase, type TestDatabase } from "../helpers/db.js";
import { insertDocument, openAppDb } from "../helpers/domain.js";
import { criarCliente, type Cliente } from "../helpers/read-tools.js";

let tdb: TestDatabase;
let h: ReturnType<typeof openAppDb>;
let cliente: Cliente;

beforeAll(async () => {
  tdb = await createMigratedDatabase();
  h = openAppDb(tdb.appUrl);
  cliente = criarCliente(h.db);
}, 120_000);
afterAll(async () => {
  await h.pool.end();
  await tdb.drop();
});

const sc = (r: { body: { result: { structuredContent: any } } }) => r.body.result.structuredContent;

async function documento(
  nome: string,
  status: string,
  tipo: string,
  corpo: string,
  resumo: string,
) {
  const id = await insertDocument(h.db, nome);
  await h.db.query(
    "insert into factos.document_status (document_id, status, doc_type, doc_date) values ($1, $2, $3, '2026-12-01')",
    [id, status, tipo],
  );
  await h.db.query(
    "insert into arquivo.archive_text (document_id, title, summary_pt, body) values ($1, $2, $3, $4)",
    [id, nome, resumo, corpo],
  );
  return id;
}

describe("search_archive: números (C1)", () => {
  // Regra QR5: os números das análises vêm de SQL (get_labs), nunca da pesquisa; e de um documento
  // rejeitado não se devolve nenhum valor lido pela AI.
  it("análises e documentos rejeitados: o snippet não traz números; os outros documentos sim", async () => {
    const corpo = "Xantelasma referido. Colesterol LDL 310 mg/dL (ref. < 130), HDL 45 mg/dL.";
    const resumo = "Perfil lipídico de dezembro: LDL 310 mg/dL";
    const pendente = await documento("a.pdf", "pending", "analises", corpo, resumo);
    const rejeitado = await documento("b.pdf", "rejected", "relatorio_medico", corpo, resumo);
    const relatorio = await documento("c.pdf", "confirmed", "relatorio_medico", corpo, resumo);

    const r = sc(await cliente.chamar("search_archive", { query: "xantelasma" }));
    const porId = new Map<string, any>(r.results.map((x: any) => [x.id, x]));
    for (const id of [pendente, rejeitado]) {
      const hit = porId.get(id);
      expect(hit, id).toBeDefined();
      expect(hit.snippet).toMatch(/xantelasma/i);
      expect(hit.snippet).not.toMatch(/\d/);
      expect(hit.snippet).not.toContain("«»");
    }
    expect(porId.get(relatorio)?.snippet).toContain("310");

    // Termo só no resumo: o excerto passa a ser o resumo da AI, também sem números.
    const s = sc(await cliente.chamar("search_archive", { query: "dezembro" }));
    const doResumo = s.results.find((x: any) => x.id === pendente);
    expect(doResumo.snippet_source).toBe("resumo");
    expect(doResumo.snippet).toMatch(/^Resumo \(gerado a partir do documento\): Perfil lipídico/);
    expect(doResumo.snippet).not.toMatch(/\d/);
  });
});

describe("get_document: confirmado sem marcadores (C3)", () => {
  it("documento confirmado sem marcadores confirmados não mostra a extração como por confirmar", async () => {
    const id = await insertDocument(h.db, "confirmado-sem-marcadores.pdf");
    const raw = {
      doc_date: "2026-12-01",
      doc_type: "analises",
      markers: [
        { marker: "tsh", value: 2.1, unit: "mIU/L", collected_on: "2026-12-01", flags: ["x"] },
      ],
    };
    await h.db.query(
      "insert into arquivo.document_extraction (document_id, model, prompt_version, raw) values ($1, 'm', 'p', $2::jsonb)",
      [id, JSON.stringify(raw)],
    );
    await h.db.query(
      "insert into factos.document_status (document_id, status, doc_type, doc_date) values ($1, 'confirmed', 'analises', '2026-12-01')",
      [id],
    );
    const s = sc(await cliente.chamar("get_document", { id }));
    expect(s).toMatchObject({ status: "confirmed", markers_source: "nenhum", markers: [] });
    expect(s.extraction_id ?? null).toBeNull();
  });
});
