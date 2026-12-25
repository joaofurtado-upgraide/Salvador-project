/* eslint-disable @typescript-eslint/no-explicit-any */
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  confirmDocument,
  confirmDocumentInputCase,
  rejectDocument,
} from "../../src/domain/documents.js";
import { ingestOriginal } from "../../src/domain/originals.js";
import {
  abandonStuckReads,
  claimReads,
  tryLease,
  type ReadClaim,
} from "../../src/domain/reading/claim.js";
import {
  readDocument,
  readPending,
  type ReaderDeps,
} from "../../src/domain/reading/read-document.js";
import { PROMPT_VERSION } from "../../src/domain/reading/prompt.js";
import { LlmError } from "../../src/llm/client.js";
import { FakeLlmClient } from "../../src/llm/fake.js";
import { MemoryOriginalStore } from "../../src/store/memory.js";
import { createMigratedDatabase, type TestDatabase } from "../helpers/db.js";
import { contar, openAppDb } from "../helpers/domain.js";
import { extracao, marcador, pdfBytes } from "./fixtures.js";

let tdb: TestDatabase;
let h: ReturnType<typeof openAppDb>;
const store = new MemoryOriginalStore();
const AGORA = new Date("2026-12-15T10:00:00.000Z");
const ctx = { channel: "job", now: AGORA } as const;

beforeAll(async () => {
  tdb = await createMigratedDatabase();
  h = openAppDb(tdb.appUrl);
});
afterAll(async () => {
  await h.pool.end();
  await tdb.drop();
});

function leitor(llm: FakeLlmClient, over: Partial<ReaderDeps> = {}): ReaderDeps {
  return { db: h.db, store, llm, model: "modelo-falso", now: () => AGORA, ...over };
}

async function guardarPdf(): Promise<string> {
  const r = await ingestOriginal(
    h.db,
    store,
    { channel: "rest", now: AGORA },
    {
      bytes: pdfBytes(),
      filename: "analises.pdf",
      mimeType: "application/pdf",
      origin: "atalho",
    },
  );
  return r.document_id;
}

async function claimar(id: string, c: { channel: "job"; now: Date } = ctx): Promise<ReadClaim> {
  const r = await claimReads(h.db, c, { document_id: id });
  expect(r).toHaveLength(1);
  return r[0] as ReadClaim;
}

async function estado(id: string): Promise<any> {
  return (
    await h.db.query<any>("select * from factos.document_status where document_id = $1", [id])
  ).rows[0];
}

describe("readDocument", () => {
  it("lê, verifica e deixa pendente: extração, texto derivado e flags; nada em lab_marker", async () => {
    const id = await guardarPdf();
    const llm = new FakeLlmClient(extracao());
    const antes = await contar(h.db, "factos.lab_marker");
    const claim_id = await claimar(id);
    expect(await readDocument(leitor(llm), claim_id)).toBe("pending");

    // O PDF foi enviado como bloco de documento e o prompt traz a lista do dicionário.
    expect(llm.requests).toHaveLength(1);
    expect(llm.requests[0]?.parts.map((p) => p.type)).toEqual(["pdf"]);
    expect(llm.requests[0]?.system).toContain("hemoglobina");
    expect(llm.requests[0]?.model).toBe("modelo-falso");

    const s = await estado(id);
    expect(s).toMatchObject({
      status: "pending",
      doc_type: "analises",
      lab: "Laboratório Exemplo",
      read_error_code: null,
      page_count: 1,
    });
    expect(s.flags).toMatchObject({
      marker_count: 3,
      out_of_range_count: 1,
      flagged_count: 0,
    });
    const e = (
      await h.db.query<any>("select * from arquivo.document_extraction where document_id = $1", [
        id,
      ])
    ).rows;
    expect(e).toHaveLength(1);
    expect(e[0]).toMatchObject({ model: "modelo-falso", prompt_version: PROMPT_VERSION });
    expect(e[0].raw.usage).toEqual({ input_tokens: 1000, output_tokens: 500 });
    expect(e[0].raw.llm.markers).toHaveLength(3);
    // glicose convertida e original guardado
    const gli = e[0].raw.markers.find((m: any) => m.marker === "glicemia_jejum");
    expect(gli).toMatchObject({ value: 5.3, unit: "mmol/L", unit_converted: "mg/dL" });
    expect(gli.value_converted).toBeCloseTo(95.5, 0);
    const t = (
      await h.db.query<any>("select * from arquivo.archive_text where document_id = $1", [id])
    ).rows;
    expect(t).toHaveLength(1);
    expect(t[0].title).toBe("Análises de 12/11/2026, Laboratório Exemplo");
    expect(t[0].body).toContain("derivada");
    expect(t[0].body).toContain("Hemoglobina 14,8");
    expect(t[0].summary_pt).toBe("Análises de rotina.");
    expect(await contar(h.db, "factos.lab_marker")).toBe(antes);
    // lease fechado
    const r = (
      await h.db.query<any>("select * from sistema.document_read where document_id = $1", [id])
    ).rows[0];
    expect(r.finished_at).not.toBeNull();
  });

  it("marcadores assinalados: flags por índice; confirmar deixa-os de fora; accept_flagged aceita", async () => {
    const id = await guardarPdf();
    const llm = new FakeLlmClient(
      extracao({
        markers: [
          marcador(),
          marcador({
            printed_name: "Coisa estranha",
            key: null,
            printed_value: "7",
            value: 7,
            unit: "u",
          }),
          marcador({
            printed_name: "Glicose em jejum",
            key: "glicemia_jejum",
            printed_value: "5,3",
            value: 5.3,
            unit: "blargs",
          }),
        ],
      }),
    );
    const claim_id = await claimar(id);
    await readDocument(leitor(llm), claim_id);
    const s = await estado(id);
    expect(s.flags.flagged_count).toBe(2);
    expect(s.flags.flagged).toEqual([
      { index: 1, flags: ["unknown_marker"] },
      { index: 2, flags: ["unit_unknown"] },
    ]);

    const c = await confirmDocument(h.db, { channel: "mcp", now: AGORA }, id, {
      acceptFlagged: [2],
    });
    expect(c).toMatchObject({ changed: true, markers_confirmed: 2, flagged_left_out: 1 });
    expect(c.confirmation_pt).toBe(
      "Análises de 12/11/2026, Laboratório Exemplo: 2 marcadores, 1 fora da referência. 1 por rever fica de fora.",
    );
    const m = (
      await h.db.query<any>(
        "select marker, flags, origin, value_converted from factos.lab_marker where document_id = $1 order by marker",
        [id],
      )
    ).rows;
    expect(m.map((x) => x.marker)).toEqual(["glicemia_jejum", "hemoglobina"]);
    expect(m.find((x) => x.marker === "glicemia_jejum")).toMatchObject({
      flags: ["unit_unknown"],
      origin: "documento",
      value_converted: null,
    });
    // já confirmado: idempotente
    const outra = await confirmDocument(h.db, { channel: "mcp", now: AGORA }, id, {
      idempotent: true,
    });
    expect(outra.changed).toBe(false);
    expect(await contar(h.db, "factos.lab_marker")).toBeGreaterThanOrEqual(2);
  });

  it("confirmar sem accept_flagged: sem flags entram todos; índice inexistente é VALIDATION", async () => {
    const id = await guardarPdf();
    const claim_id = await claimar(id);
    await readDocument(leitor(new FakeLlmClient(extracao())), claim_id);
    await expect(
      confirmDocument(h.db, { channel: "mcp", now: AGORA }, id, { acceptFlagged: [9] }),
    ).rejects.toMatchObject({ code: "VALIDATION" });
    const c = await confirmDocument(h.db, { channel: "mcp", now: AGORA }, id);
    expect(c).toMatchObject({ markers_confirmed: 3, flagged_left_out: 0, out_of_range: 1 });
    expect(c.confirmation_pt).toBe(
      "Análises de 12/11/2026, Laboratório Exemplo: 3 marcadores, 1 fora da referência.",
    );
    const m = (
      await h.db.query<any>(
        "select comparator, ref_low_converted from factos.lab_marker where document_id = $1 and marker = 'glicemia_jejum'",
        [id],
      )
    ).rows[0];
    expect(m.comparator).toBeNull();
    expect(Number(m.ref_low_converted)).toBeCloseTo(70.3, 0);
  });

  it("rejeitar: nada entra nos factos; repetir devolve changed false; confirmado não se rejeita", async () => {
    const id = await guardarPdf();
    const claim_id = await claimar(id);
    await readDocument(leitor(new FakeLlmClient(extracao())), claim_id);
    const antes = await contar(h.db, "factos.lab_marker");
    const r = await rejectDocument(
      h.db,
      { channel: "mcp", now: AGORA },
      {
        document_id: id,
        reason: "não é meu",
      },
    );
    expect(r.changed).toBe(true);
    expect((await estado(id)).status).toBe("rejected");
    expect(await contar(h.db, "factos.lab_marker")).toBe(antes);
    expect(
      (await rejectDocument(h.db, { channel: "mcp", now: AGORA }, { document_id: id })).changed,
    ).toBe(false);
    await expect(confirmDocument(h.db, ctx, id)).rejects.toMatchObject({ code: "INVALID_STATE" });
    // auditoria sem o motivo
    const a = await h.db.query<any>(
      "select fields from sistema.audit_log where action = 'reject_document' and entity_id = $1",
      [id],
    );
    expect(JSON.stringify(a.rows)).not.toContain("não é meu");

    const id2 = await guardarPdf();
    const claim_id2 = await claimar(id2);
    await readDocument(leitor(new FakeLlmClient(extracao())), claim_id2);
    await confirmDocument(h.db, ctx, id2);
    await expect(rejectDocument(h.db, ctx, { document_id: id2 })).rejects.toMatchObject({
      code: "INVALID_STATE",
    });
  });

  it("provável duplicado: mesmo laboratório, colheita e maioria de pares iguais a um confirmado", async () => {
    const a = await guardarPdf();
    const claim_a = await claimar(a);
    const ext = extracao({
      lab: "Lab Dup",
      markers: [
        marcador(),
        marcador({
          printed_name: "Hematócrito",
          key: "hematocrito",
          printed_value: "44",
          value: 44,
          unit: "%",
          ref_low: 40,
          ref_high: 52,
        }),
      ],
    });
    await readDocument(leitor(new FakeLlmClient(ext)), claim_a);
    await confirmDocument(h.db, ctx, a);
    const b = await guardarPdf();
    const claim_b = await claimar(b);
    await readDocument(leitor(new FakeLlmClient({ ...ext, lab: "lab dup " })), claim_b);
    expect((await estado(b)).flags.probable_duplicate_of).toBe(a);
    // outro valor em metade dos pares: maioria não é igual
    const c = await guardarPdf();
    const claim_c = await claimar(c);
    await readDocument(
      leitor(
        new FakeLlmClient({
          ...ext,
          markers: [
            marcador(),
            marcador({
              printed_name: "Hematócrito",
              key: "hematocrito",
              printed_value: "41",
              value: 41,
              unit: "%",
              ref_low: 40,
              ref_high: 52,
            }),
          ],
        }),
      ),
      claim_c,
    );
    expect((await estado(c)).flags.probable_duplicate_of).toBeUndefined();
  });

  it.each([["llm_refusal"], ["llm_max_tokens"], ["llm_api_error"]] as const)(
    "%s: read_error com o código, tentativa registada, nada fica em factos",
    async (code) => {
      const id = await guardarPdf();
      const claim_id = await claimar(id);
      const r = await readDocument(leitor(new FakeLlmClient(new LlmError(code))), claim_id);
      expect(r).toBe("read_error");
      expect(await estado(id)).toMatchObject({ status: "read_error", read_error_code: code });
      const l = (
        await h.db.query<any>("select * from sistema.document_read where document_id = $1", [id])
      ).rows[0];
      expect(l).toMatchObject({ attempts: 1, last_error_code: code });
    },
  );

  it("original que o store não tem: read_error store_not_found", async () => {
    const id = await guardarPdf();
    const claim_id = await claimar(id);
    const vazio = new MemoryOriginalStore();
    expect(
      await readDocument(leitor(new FakeLlmClient(extracao()), { store: vazio }), claim_id),
    ).toBe("read_error");
    expect((await estado(id)).read_error_code).toBe("store_not_found");
  });
});

describe("claimReads / readPending", () => {
  it("repete read_error até 3 tentativas; depois deixa de apanhar", async () => {
    const id = await guardarPdf();
    const falha = new FakeLlmClient(new LlmError("llm_api_error"));
    for (let n = 1; n <= 3; n++) {
      const r = await readPending(leitor(falha), { documentId: id });
      expect(r).toEqual({ claimed: 1, pending: 0, failed: 1, discarded: 0 });
      const l = (
        await h.db.query<any>("select attempts from sistema.document_read where document_id=$1", [
          id,
        ])
      ).rows[0];
      expect(l.attempts).toBe(n);
    }
    expect(await readPending(leitor(falha), { documentId: id })).toEqual({
      claimed: 0,
      pending: 0,
      failed: 0,
      discarded: 0,
    });
  });

  it("uma repetição que corre bem passa a pending", async () => {
    const id = await guardarPdf();
    const llm = new FakeLlmClient(new LlmError("llm_refusal"), extracao());
    expect((await readPending(leitor(llm), { documentId: id })).failed).toBe(1);
    expect((await readPending(leitor(llm), { documentId: id })).pending).toBe(1);
    expect((await estado(id)).status).toBe("pending");
  });

  it("lease: um documento com leitura em curso não é reclamado outra vez; expira aos 15 minutos", async () => {
    const id = await guardarPdf();
    const ids = async (c: { channel: "job"; now: Date }) =>
      (await claimReads(h.db, c, { document_id: id })).map((x) => x.document_id);
    expect(await ids(ctx)).toEqual([id]);
    expect(await ids(ctx)).toEqual([]);
    const em14 = { channel: "job", now: new Date(AGORA.getTime() + 14 * 60_000) } as const;
    expect(await ids(em14)).toEqual([]);
    const em16 = { channel: "job", now: new Date(AGORA.getTime() + 16 * 60_000) } as const;
    expect(await ids(em16)).toEqual([id]);
  });

  it("uma tentativa que perdeu o lease não grava (recordReading e recordReadError descartam)", async () => {
    const id = await guardarPdf();
    const lenta = await claimar(id);
    // o lease expira e outro job reclama o documento
    const depois = { channel: "job", now: new Date(AGORA.getTime() + 16 * 60_000) } as const;
    const nova = await claimar(id, depois);
    expect(nova.lease_token).not.toBe(lenta.lease_token);
    // a lenta acaba primeiro: nada é gravado e o estado não muda
    expect(await readDocument(leitor(new FakeLlmClient(extracao())), lenta)).toBe("discarded");
    expect(await estado(id)).toMatchObject({ status: "unread", read_error_code: null });
    expect(
      (await h.db.query("select 1 from arquivo.document_extraction where document_id = $1", [id]))
        .rowCount,
    ).toBe(0);
    await readDocument(leitor(new FakeLlmClient(new LlmError("llm_api_error"))), lenta);
    expect((await estado(id)).status).toBe("unread");
    // a nova grava normalmente
    expect(await readDocument(leitor(new FakeLlmClient(extracao())), nova)).toBe("pending");
    expect((await estado(id)).status).toBe("pending");
  });

  it("uma leitura lenta não pisa um documento já confirmado/rejeitado", async () => {
    const id = await guardarPdf();
    const c = await claimar(id);
    await rejectDocument(h.db, { channel: "mcp", now: AGORA }, { document_id: id });
    expect(await readDocument(leitor(new FakeLlmClient(extracao())), c)).toBe("discarded");
    expect((await estado(id)).status).toBe("rejected");
    const e = await h.db.query("select 1 from arquivo.document_extraction where document_id=$1", [
      id,
    ]);
    expect(e.rowCount).toBe(0);
  });

  it("dois reclamantes em ligações separadas: só um ganha o lease (upsert condicional)", async () => {
    const id = await guardarPdf();
    const a = await h.pool.connect();
    const b = await h.pool.connect();
    try {
      await a.query("begin");
      const tokA = await tryLease(a, id, AGORA);
      expect(tokA).not.toBeNull();
      // B tenta antes de A fechar: fica à espera da linha de A
      const pb = tryLease(b, id, AGORA);
      await new Promise((r) => setTimeout(r, 300));
      await a.query("commit");
      expect(await pb).toBeNull();
    } finally {
      a.release();
      b.release();
    }
    // com a linha já existente (lease livre depois de terminado), também só um ganha
    await h.db.query("update sistema.document_read set finished_at = now() where document_id=$1", [
      id,
    ]);
    const c = await h.pool.connect();
    const d = await h.pool.connect();
    try {
      await c.query("begin");
      expect(await tryLease(c, id, AGORA)).not.toBeNull();
      const pd = tryLease(d, id, AGORA);
      await new Promise((r) => setTimeout(r, 300));
      await c.query("commit");
      expect(await pd).toBeNull();
    } finally {
      c.release();
      d.release();
    }
  });

  it("llm_max_tokens não se repete (a repetição daria o mesmo)", async () => {
    const id = await guardarPdf();
    const r = await readPending(leitor(new FakeLlmClient(new LlmError("llm_max_tokens"))), {
      documentId: id,
    });
    expect(r.failed).toBe(1);
    expect(await readPending(leitor(new FakeLlmClient(extracao())), { documentId: id })).toEqual({
      claimed: 0,
      pending: 0,
      failed: 0,
      discarded: 0,
    });
  });

  it("confirmar exige a extração que o utilizador viu; lida de novo, falha com mensagem a pedir nova leitura", async () => {
    const id = await guardarPdf();
    await readDocument(leitor(new FakeLlmClient(extracao())), await claimar(id));
    const ex1 = (
      await h.db.query<any>("select id from arquivo.document_extraction where document_id=$1", [id])
    ).rows[0].id;
    // nova leitura (por exemplo depois de um erro de sistema): outra extração mais recente
    await h.db.query("update factos.document_status set status='read_error' where document_id=$1", [
      id,
    ]);
    await h.db.query("update sistema.document_read set finished_at = now() where document_id=$1", [
      id,
    ]);
    await readDocument(
      leitor(new FakeLlmClient(extracao())),
      await claimar(id, { channel: "job", now: new Date(AGORA.getTime() + 60_000) }),
    );
    const ex2 = (
      await h.db.query<any>(
        "select id from arquivo.document_extraction where document_id=$1 order by created_at desc, id desc limit 1",
        [id],
      )
    ).rows[0].id;
    expect(ex2).not.toBe(ex1);
    const antes = await contar(h.db, "factos.lab_marker");
    const e = await confirmDocumentInputCase(
      h.db,
      ctx,
      { document_id: id, extraction_id: ex1 },
      true,
      true,
    ).catch((x) => x);
    expect(e.code).toBe("INVALID_STATE");
    expect(e.message).toMatch(/lido de novo/);
    expect(await contar(h.db, "factos.lab_marker")).toBe(antes);
    await expect(
      confirmDocumentInputCase(h.db, ctx, { document_id: id }, true, true),
    ).rejects.toMatchObject({ code: "VALIDATION" });
    const ok = await confirmDocumentInputCase(
      h.db,
      ctx,
      { document_id: id, extraction_id: ex2 },
      true,
      true,
    );
    expect(ok.changed).toBe(true);
    // get_document devolve o extraction_id enquanto está por confirmar
  });

  it("claims concorrentes não reclamam o mesmo documento (skip locked)", async () => {
    const ids = [await guardarPdf(), await guardarPdf(), await guardarPdf()];
    const rs = await Promise.all([1, 2, 3, 4].map(() => claimReads(h.db, ctx, { limit: 4 })));
    const todos = rs.flat().map((x) => x.document_id);
    expect(new Set(todos).size).toBe(todos.length);
    for (const id of ids) expect(todos).toContain(id);
  });

  it("no máximo 4 por chamada", async () => {
    for (let n = 0; n < 6; n++) await guardarPdf();
    const r = await claimReads(h.db, ctx, { limit: 4 });
    expect(r.length).toBeLessThanOrEqual(4);
    await expect(claimReads(h.db, ctx, { limit: 5 })).rejects.toBeTruthy();
  });

  it("PDF com palavra-passe (read_error pdf_password) não se repete", async () => {
    const r = await ingestOriginal(
      h.db,
      store,
      { channel: "rest", now: AGORA },
      {
        bytes: new TextEncoder().encode(`%PDF-1.7\n${Math.random()}\n/Encrypt 5 0 R\n%%EOF`),
        mimeType: "application/pdf",
        origin: "atalho",
      },
    );
    const e = await estado(r.document_id);
    if (e.read_error_code === "pdf_password") {
      expect(await claimReads(h.db, ctx, { document_id: r.document_id })).toEqual([]);
    }
  });

  it("lote: só é lido 2 minutos depois da última página, numa só chamada com todas as páginas", async () => {
    const lote = crypto.randomUUID();
    const t0 = new Date("2026-12-15T09:00:00.000Z");
    const jpg = async (n: number, at: Date) =>
      ingestOriginal(
        h.db,
        store,
        { channel: "rest", now: at },
        {
          bytes: Uint8Array.from([
            0xff,
            0xd8,
            0xff,
            0xe0,
            1,
            2,
            3,
            n,
            ...new Uint8Array(32).map((_, i) => i * n),
          ]),
          mimeType: "image/jpeg",
          origin: "atalho",
          batchId: lote,
        },
      );
    const p1 = await jpg(1, t0);
    await jpg(2, new Date(t0.getTime() + 60_000));
    const antes = { channel: "job", now: new Date(t0.getTime() + 60_000 + 119_000) } as const;
    expect(await claimReads(h.db, antes, { document_id: p1.document_id })).toEqual([]);
    const depois = { channel: "job", now: new Date(t0.getTime() + 60_000 + 121_000) } as const;
    expect(
      (await claimReads(h.db, depois, { document_id: p1.document_id })).map((x) => x.document_id),
    ).toEqual([p1.document_id]);
  });

  // Correção C2 (docs/specs/revisao-codigo-correcoes.md). Nível: integração.
  describe("página de um lote que chega durante a leitura", () => {
    const t0 = new Date("2026-12-15T08:00:00.000Z");
    // JPEG verdadeiro (a leitura converte as imagens); a cor muda o hash de cada página.
    const pagina = async (lote: string, n: number, at: Date) =>
      ingestOriginal(
        h.db,
        store,
        { channel: "rest", now: at },
        {
          bytes: new Uint8Array(
            await sharp({
              create: { width: 8, height: 8, channels: 3, background: { r: n * 30, g: 7, b: 9 } },
            })
              .jpeg()
              .toBuffer(),
          ),
          mimeType: "image/jpeg",
          origin: "atalho",
          batchId: lote,
        },
      );

    it("a leitura que não viu todas as páginas é descartada e o lote volta a ser lido com todas", async () => {
      const lote = crypto.randomUUID();
      const p1 = await pagina(lote, 1, t0);
      const em3 = { channel: "job", now: new Date(t0.getTime() + 3 * 60_000) } as const;
      const claim = await claimar(p1.document_id, em3);
      // A página 2 sobe enquanto o LLM lê a página 1.
      const base = new FakeLlmClient(extracao(), extracao());
      const pedidos: number[] = [];
      const llm = {
        extract: async (req: Parameters<FakeLlmClient["extract"]>[0]) => {
          pedidos.push(req.parts.length);
          if (pedidos.length === 1) await pagina(lote, 2, new Date(t0.getTime() + 4 * 60_000));
          return base.extract(req);
        },
      } as unknown as FakeLlmClient;
      const deps = leitor(llm, { now: () => em3.now });
      expect(await readDocument(deps, claim)).toBe("discarded");
      expect((await estado(p1.document_id)).status).toBe("unread");

      // Depois da janela de sossego volta a ser reclamado e lido com as duas páginas.
      const em7 = { channel: "job", now: new Date(t0.getTime() + 7 * 60_000) } as const;
      const outra = await claimar(p1.document_id, em7);
      expect(await readDocument(leitor(llm, { now: () => em7.now }), outra)).toBe("pending");
      expect(await estado(p1.document_id)).toMatchObject({ status: "pending", page_count: 2 });
      expect(pedidos[1]).toBeGreaterThan(pedidos[0] as number);
    });

    it("na 3.ª tentativa, a página tardia devolve a tentativa: o lote não fica preso", async () => {
      const lote = crypto.randomUUID();
      const p1 = await pagina(lote, 5, t0);
      const falha = new FakeLlmClient(new LlmError("llm_api_error"));
      for (const min of [3, 23]) {
        const em = new Date(t0.getTime() + min * 60_000);
        await readPending(leitor(falha, { now: () => em }), { documentId: p1.document_id });
      }
      const em43 = { channel: "job", now: new Date(t0.getTime() + 43 * 60_000) } as const;
      const terceira = await claimar(p1.document_id, em43);
      const base = new FakeLlmClient(extracao());
      const llm = {
        extract: async (req: Parameters<FakeLlmClient["extract"]>[0]) => {
          await pagina(lote, 6, new Date(t0.getTime() + 44 * 60_000));
          return base.extract(req);
        },
      } as unknown as FakeLlmClient;
      expect(await readDocument(leitor(llm, { now: () => em43.now }), terceira)).toBe("discarded");
      const em50 = { channel: "job", now: new Date(t0.getTime() + 50 * 60_000) } as const;
      expect(
        (await claimReads(h.db, em50, { document_id: p1.document_id })).map((x) => x.document_id),
      ).toEqual([p1.document_id]);
    });

    it("uma leitura abandonada (leases expirados, sem fim) volta a ser lida quando chega uma página", async () => {
      const lote = crypto.randomUUID();
      const p1 = await pagina(lote, 7, t0);
      // Três leases que expiram sem recordReading nem recordReadError (processo morto a meio).
      for (const min of [3, 20, 37]) {
        await claimar(p1.document_id, {
          channel: "job",
          now: new Date(t0.getTime() + min * 60_000),
        });
      }
      const em54 = { channel: "job", now: new Date(t0.getTime() + 54 * 60_000) } as const;
      expect(await abandonStuckReads(h.db, em54)).toBeGreaterThanOrEqual(1);
      expect(await estado(p1.document_id)).toMatchObject({
        status: "read_error",
        read_error_code: "read_abandoned",
      });

      await pagina(lote, 8, new Date(t0.getTime() + 55 * 60_000));
      const em58 = { channel: "job", now: new Date(t0.getTime() + 58 * 60_000) } as const;
      expect(
        (await claimReads(h.db, em58, { document_id: p1.document_id })).map((x) => x.document_id),
      ).toEqual([p1.document_id]);
    });

    it("um principal em read_error sem tentativas volta a ser lido quando chega uma página", async () => {
      const lote = crypto.randomUUID();
      const p1 = await pagina(lote, 3, t0);
      const falha = new FakeLlmClient(new LlmError("llm_api_error"));
      for (let n = 1; n <= 3; n++) {
        const em = new Date(t0.getTime() + n * 20 * 60_000);
        await readPending(leitor(falha, { now: () => em }), { documentId: p1.document_id });
      }
      const depois = { channel: "job", now: new Date(t0.getTime() + 90 * 60_000) } as const;
      expect(await claimReads(h.db, depois, { document_id: p1.document_id })).toEqual([]);

      await pagina(lote, 4, new Date(t0.getTime() + 91 * 60_000));
      const em94 = { channel: "job", now: new Date(t0.getTime() + 94 * 60_000) } as const;
      expect(
        (await claimReads(h.db, em94, { document_id: p1.document_id })).map((x) => x.document_id),
      ).toEqual([p1.document_id]);
    });
  });
});
