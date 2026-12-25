/* eslint-disable @typescript-eslint/no-explicit-any */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { ingestOriginal } from "../../src/domain/originals.js";
import { createReadTrigger } from "../../src/domain/reading/trigger.js";
import { runJobs } from "../../src/jobs.js";
import { LlmError } from "../../src/llm/client.js";
import { FakeLlmClient } from "../../src/llm/fake.js";
import { MemoryOriginalStore } from "../../src/store/memory.js";
import { createMigratedDatabase, type TestDatabase } from "../helpers/db.js";
import { openAppDb } from "../helpers/domain.js";
import { criarCliente } from "../helpers/read-tools.js";
import { extracao, pdfBytes } from "./fixtures.js";

let tdb: TestDatabase;
let h: ReturnType<typeof openAppDb>;
const store = new MemoryOriginalStore();
const AGORA = new Date("2026-12-15T14:07:00.000Z");

beforeAll(async () => {
  tdb = await createMigratedDatabase();
  h = openAppDb(tdb.appUrl);
});
afterAll(async () => {
  await h.pool.end();
  await tdb.drop();
});

async function guardar(): Promise<string> {
  return (
    await ingestOriginal(
      h.db,
      store,
      { channel: "rest", now: AGORA },
      {
        bytes: pdfBytes(),
        filename: "segredo-nome.pdf",
        mimeType: "application/pdf",
        origin: "atalho",
      },
    )
  ).document_id;
}
const estado = async (id: string): Promise<any> =>
  (await h.db.query<any>("select * from factos.document_status where document_id=$1", [id]))
    .rows[0];

describe("job read_documents", () => {
  it("sem leitor configurado regista skipped/not_configured", async () => {
    const r = await runJobs(h.db, AGORA, { reader: null });
    expect(r).toEqual([{ job: "read_documents", result: "skipped" }]);
    const l = await h.db.query<any>(
      "select status, error_code from sistema.job_run where job = 'read_documents'",
    );
    expect(l.rows).toEqual([{ status: "skipped", error_code: "not_configured" }]);
  });

  it("skipped/not_configured fica uma só vez por dia de Lisboa", async () => {
    const dia2 = new Date("2026-12-20T14:07:00.000Z");
    await runJobs(h.db, dia2, { reader: null });
    await runJobs(h.db, new Date(dia2.getTime() + 15 * 60_000), { reader: null });
    const n = async (dia: string) =>
      (
        await h.db.query(
          "select 1 from sistema.job_run where job = 'read_documents' and day = $1",
          [dia],
        )
      ).rowCount;
    expect(await n("2026-12-20")).toBe(1);
    await runJobs(h.db, new Date("2026-12-21T14:07:00.000Z"), { reader: null });
    expect(await n("2026-12-21")).toBe(1);
  });

  it("um job diário que falha não impede o read_documents na mesma janela", async () => {
    const id = await guardar();
    let falhas = 2; // close_day e o registo do seu erro
    const db = {
      query: h.db.query.bind(h.db),
      transaction: (fn: Parameters<typeof h.db.transaction>[0]) =>
        falhas-- > 0 ? Promise.reject(new Error("falha simulada")) : h.db.transaction(fn),
    } as typeof h.db;
    const agora = new Date("2027-01-12T05:00:00.000Z"); // close_day (Lisboa = UTC)
    const err = vi.spyOn(process.stderr, "write").mockImplementation(() => true);
    const llm = new FakeLlmClient(extracao());
    await expect(
      runJobs(db, agora, { reader: { db, store, llm, model: "m", now: () => agora } }),
    ).rejects.toThrow("falha simulada");
    err.mockRestore();
    expect((await estado(id)).status).toBe("pending");
  });

  it("recorrente: corre em todas as janelas, mesmo depois de um 'ok' no dia", async () => {
    const id = await guardar();
    const llm = new FakeLlmClient(extracao());
    const reader = { db: h.db, store, llm, model: "m", now: () => AGORA };
    const a = await runJobs(h.db, AGORA, { reader });
    expect(a).toEqual([{ job: "read_documents", result: "ok" }]);
    expect((await estado(id)).status).toBe("pending");
    const ok1 = await h.db.query(
      "select 1 from sistema.job_run where job='read_documents' and status='ok' and day='2026-12-15'",
    );
    expect(ok1.rowCount).toBe(1);
    // outro documento na janela seguinte do mesmo dia: lê na mesma
    const id2 = await guardar();
    const b = await runJobs(h.db, new Date(AGORA.getTime() + 15 * 60_000), { reader });
    expect(b).toEqual([{ job: "read_documents", result: "ok" }]);
    expect((await estado(id2)).status).toBe("pending");
    // janela sem nada para ler: não deixa linha (sem 96 linhas por dia)
    const n = (await h.db.query("select 1 from sistema.job_run where job='read_documents'"))
      .rowCount;
    await runJobs(h.db, new Date(AGORA.getTime() + 30 * 60_000), { reader });
    expect(
      (await h.db.query("select 1 from sistema.job_run where job='read_documents'")).rowCount,
    ).toBe(n);
  });

  it("apanha o que ficou read_error e repete na janela seguinte", async () => {
    const id = await guardar();
    const llm = new FakeLlmClient(new LlmError("llm_api_error"), extracao());
    const reader = { db: h.db, store, llm, model: "m", now: () => AGORA };
    await runJobs(h.db, AGORA, { reader });
    expect((await estado(id)).status).toBe("read_error");
    await runJobs(h.db, new Date(AGORA.getTime() + 15 * 60_000), { reader });
    expect((await estado(id)).status).toBe("pending");
  });

  it("sem deps o job não corre (os jobs diários continuam iguais)", async () => {
    expect(await runJobs(h.db, new Date("2026-01-15T00:00:00Z"))).toEqual([]);
  });
});

describe("job read_documents: configuração, abandono e orçamento", () => {
  it("chave presente mas armazenamento por configurar: job_run error/store_not_configured, uma vez por dia", async () => {
    const dia = new Date("2026-12-22T14:07:00.000Z");
    const deps = { reader: null, readerError: "store_not_configured" as const };
    await runJobs(h.db, dia, deps);
    await runJobs(h.db, new Date(dia.getTime() + 15 * 60_000), deps);
    const l = await h.db.query<any>(
      "select status, error_code from sistema.job_run where job = 'read_documents' and day = '2026-12-22'",
    );
    expect(l.rows).toEqual([{ status: "error", error_code: "store_not_configured" }]);
  });

  it("lease expirado com 3 tentativas: read_error/read_abandoned; lease válido e outros ficam", async () => {
    const preso = await guardar();
    const recente = await guardar();
    const normal = await guardar();
    const antigo = new Date(AGORA.getTime() - 30 * 60_000).toISOString();
    const agora = AGORA.toISOString();
    await h.db.query(
      `insert into sistema.document_read (document_id, started_at, attempts, lease_token)
       values ($1, $2, 3, gen_random_uuid()), ($3, $4, 3, gen_random_uuid()), ($5, $2, 1, gen_random_uuid())`,
      [preso, antigo, recente, agora, normal],
    );
    // 'normal' tem 1 tentativa com lease expirado: não é abandonado, é relido (FakeLlm não é usado
    // nos outros dois, que não são reclamados).
    const llm = new FakeLlmClient(extracao());
    await runJobs(h.db, AGORA, { reader: { db: h.db, store, llm, model: "m", now: () => AGORA } });
    const a = await estado(preso);
    expect(a.status).toBe("read_error");
    expect(a.read_error_code).toBe("read_abandoned");
    expect((await estado(recente)).status).toBe("unread");
    expect((await estado(normal)).status).toBe("pending");
    // idempotente: segunda janela não mexe nem audita de novo
    const n = async () =>
      (await h.db.query("select 1 from sistema.audit_log where action = 'abandon_stuck_reads'"))
        .rowCount;
    const antes = await n();
    await runJobs(h.db, new Date(AGORA.getTime() + 15 * 60_000), {
      reader: { db: h.db, store, llm, model: "m" },
    });
    expect(await n()).toBe(antes);
    expect((await estado(preso)).read_error_code).toBe("read_abandoned");
  });

  it("só reclama documentos novos com pelo menos 9 minutos de orçamento", async () => {
    const id = await guardar();
    const llm = new FakeLlmClient(extracao());
    const reader = { db: h.db, store, llm, model: "m", now: () => AGORA };
    const curto = await runJobs(h.db, AGORA, { reader, deadline: Date.now() + 8 * 60_000 });
    expect(curto).toEqual([{ job: "read_documents", result: "waiting" }]);
    expect((await estado(id)).status).toBe("unread");
    expect(llm.requests).toHaveLength(0);
    const folga = await runJobs(h.db, AGORA, { reader, deadline: Date.now() + 10 * 60_000 });
    expect(folga).toEqual([{ job: "read_documents", result: "ok" }]);
    expect((await estado(id)).status).toBe("pending");
  });
});

describe("gancho depois do upload", () => {
  it("sem leitor, não há gancho", () => {
    expect(createReadTrigger(undefined)).toBeUndefined();
  });

  it("o upload pelo MCP dispara a leitura em segundo plano", async () => {
    const llm = new FakeLlmClient(extracao());
    const gancho = createReadTrigger({ db: h.db, store, llm, model: "m" });
    const cliente = criarCliente(h.db, undefined, { store, onDocumentStored: gancho });
    const r = await cliente.chamar("upload_document", {
      filename: "x.pdf",
      mime_type: "application/pdf",
      content_base64: Buffer.from(pdfBytes()).toString("base64"),
    });
    const id = r.body.result.structuredContent.document_id as string;
    await vi.waitFor(async () => expect((await estado(id)).status).toBe("pending"), {
      timeout: 5000,
    });
    expect(llm.requests).toHaveLength(1);
  });

  it("confirm_document e reject_document pelo MCP", async () => {
    const llm = new FakeLlmClient(extracao());
    const gancho = createReadTrigger({ db: h.db, store, llm, model: "m" });
    const cliente = criarCliente(h.db, undefined, { store, onDocumentStored: gancho });
    const up = async () => {
      const r = await cliente.chamar("upload_document", {
        filename: "x.pdf",
        mime_type: "application/pdf",
        content_base64: Buffer.from(pdfBytes()).toString("base64"),
      });
      const id = r.body.result.structuredContent.document_id as string;
      await vi.waitFor(async () => expect((await estado(id)).status).toBe("pending"), {
        timeout: 5000,
      });
      return id;
    };
    const a = await up();
    const gd = await cliente.chamar("get_document", { id: a });
    const extraction_id = gd.body.result.structuredContent.extraction_id as string;
    expect(gd.body.result.structuredContent.markers_source).toBe("extraidos_por_confirmar");
    expect(extraction_id).toMatch(/^[0-9a-f-]{36}$/);
    const semId = await cliente.chamar("confirm_document", { document_id: a });
    expect(semId.body.result.isError).toBe(true);
    const c = await cliente.chamar("confirm_document", { document_id: a, extraction_id });
    expect(c.body.result.isError).toBeFalsy();
    expect(c.body.result.structuredContent).toMatchObject({
      changed: true,
      markers_confirmed: 3,
      out_of_range: 1,
    });
    expect(c.body.result.structuredContent.confirmation_pt).toContain("3 marcadores");
    const c2 = await cliente.chamar("confirm_document", { document_id: a, extraction_id });
    expect(c2.body.result.structuredContent.changed).toBe(false);
    const mau = await cliente.chamar("confirm_document", { document_id: "abc", extraction_id });
    expect(mau.body.result.isError).toBe(true);
    const b = await up();
    const r = await cliente.chamar("reject_document", { document_id: b, reason: "engano" });
    expect(r.body.result.structuredContent).toMatchObject({ changed: true });
    expect((await estado(b)).status).toBe("rejected");
  });

  it("nada de conteúdo de documentos nos logs (nome do ficheiro, marcadores, transcrição)", async () => {
    vi.stubEnv("LOG_LEVEL", "info");
    const saida: string[] = [];
    const o = vi
      .spyOn(process.stdout, "write")
      .mockImplementation((s) => (saida.push(String(s)), true));
    const e = vi
      .spyOn(process.stderr, "write")
      .mockImplementation((s) => (saida.push(String(s)), true));
    try {
      const id = await guardar();
      const llm = new FakeLlmClient(new LlmError("llm_api_error"), extracao());
      const reader = { db: h.db, store, llm, model: "m", now: () => AGORA };
      await runJobs(h.db, AGORA, { reader });
      await runJobs(h.db, new Date(AGORA.getTime() + 15 * 60_000), { reader });
      expect((await estado(id)).status).toBe("pending");
    } finally {
      o.mockRestore();
      e.mockRestore();
      vi.unstubAllEnvs();
    }
    const tudo = saida.join("");
    expect(tudo).toContain("document.read");
    for (const proibido of [
      "segredo-nome",
      "Hemoglobina",
      "Laboratório Exemplo",
      "14,8",
      "Análises",
    ]) {
      expect(tudo).not.toContain(proibido);
    }
  });
});
