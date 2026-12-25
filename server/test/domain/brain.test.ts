import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DomainError } from "../../src/domain/errors.js";
import { confirmDocument, listLabMarkers, registerExtraction } from "../../src/domain/documents.js";
import { saveDailyInsight } from "../../src/domain/insights.js";
import { recordMeasurement } from "../../src/domain/measurements.js";
import { saveNote } from "../../src/domain/notes.js";
import { createMigratedDatabase, type TestDatabase } from "../helpers/db.js";
import {
  AGORA,
  contagensFactos,
  contar,
  ctx,
  insertDocument,
  openAppDb,
} from "../helpers/domain.js";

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

const EXTRACAO = {
  doc_date: "2026-11-20",
  lab: "Laboratório Fictício",
  doc_type: "analises",
  markers: [
    { marker: "Colesterol total", value: 212, unit: "mg/dL", ref_high: 190 },
    {
      marker: "Glicose",
      value: 5.4,
      unit: "mmol/L",
      value_converted: 97,
      unit_converted: "mg/dL",
      collected_on: "2026-11-19",
    },
    { marker: "Urina tipo II", value_text: "Normal", unit: "" },
  ],
};

async function erroDe(p: Promise<unknown>): Promise<DomainError> {
  const e = await p.then(
    () => null,
    (x: unknown) => x,
  );
  expect(e).toBeInstanceOf(DomainError);
  return e as DomainError;
}

describe("saveNote", () => {
  it("grava em arquivo.note e archive_text e não toca em factos", async () => {
    const antes = await contagensFactos(h.db);
    const texto = "guarda isto para o médico: dor de cabeça ao fim da tarde";
    const n = await saveNote(h.db, ctx, { text: texto });
    expect(n.id).toBeTruthy();
    const note = await h.db.query<{ text: string }>("select text from arquivo.note where id = $1", [
      n.id,
    ]);
    expect(note.rows[0]?.text).toBe(texto);
    const arq = await h.db.query<{ body: string; language: string; title: string }>(
      "select body, language, title from arquivo.archive_text where note_id = $1",
      [n.id],
    );
    expect(arq.rows[0]).toEqual({ body: texto, language: "pt", title: texto.slice(0, 60) });
    expect(await contagensFactos(h.db)).toEqual(antes);
  });

  it("usa o tópico como título", async () => {
    const n = await saveNote(h.db, ctx, { text: "texto", topic: "Cardiologia" });
    const r = await h.db.query<{ title: string }>(
      "select title from arquivo.archive_text where note_id = $1",
      [n.id],
    );
    expect(r.rows[0]?.title).toBe("Cardiologia");
  });

  it("rejeita texto vazio", async () => {
    expect((await erroDe(saveNote(h.db, ctx, { text: "   " }))).code).toBe("VALIDATION");
  });
});

describe("documentos e marcadores", () => {
  it("pendente não aparece; depois de confirmar aparece com confirmed_at; reconfirmar falha", async () => {
    const docId = await insertDocument(h.db);
    await registerExtraction(h.db, ctx, {
      document_id: docId,
      model: "modelo-ficticio",
      prompt_version: "v1",
      raw: EXTRACAO,
    });
    const st = await h.db.query<{ status: string }>(
      "select status from factos.document_status where document_id = $1",
      [docId],
    );
    expect(st.rows[0]?.status).toBe("pending");
    expect(await contar(h.db, "factos.lab_marker")).toBe(0);
    expect(await listLabMarkers(h.db, {})).toEqual([]);

    const c = await confirmDocument(h.db, ctx, docId);
    expect(c.markers_confirmed).toBe(3);

    const todos = await listLabMarkers(h.db, {});
    expect(todos).toHaveLength(3);
    const col = todos.find((m) => m.marker === "Colesterol total");
    expect(col?.confirmed_at).toBeTruthy();
    expect(new Date(col?.confirmed_at as string | Date).toISOString()).toBe(AGORA.toISOString());
    expect(col?.document_id).toBe(docId);
    expect(col?.filename).toBe("analise-ficticia.pdf");
    expect(String(col?.collected_on)).toContain("2026-11-20");
    const gli = todos.find((m) => m.marker === "Glicose");
    expect(String(gli?.collected_on)).toContain("2026-11-19");
    // numeric chega como número (e não como texto) e null continua null.
    expect(col?.value).toBe(212);
    expect(col?.ref_high).toBe(190);
    expect(col?.ref_low).toBeNull();
    expect(gli?.value).toBe(5.4);
    expect(gli?.value_converted).toBe(97);

    const st2 = await h.db.query<{ status: string; confirmed_at: Date }>(
      "select status, confirmed_at from factos.document_status where document_id = $1",
      [docId],
    );
    expect(st2.rows[0]?.status).toBe("confirmed");
    expect(st2.rows[0]?.confirmed_at.toISOString()).toBe(AGORA.toISOString());

    expect((await erroDe(confirmDocument(h.db, ctx, docId))).code).toBe("INVALID_STATE");
    expect(await contar(h.db, "factos.lab_marker")).toBe(3);
  });

  it("filtra por marcador e datas", async () => {
    const so = await listLabMarkers(h.db, { marker: "Glicose" });
    expect(so).toHaveLength(1);
    expect(await listLabMarkers(h.db, { from: "2026-11-20" })).toHaveLength(2);
    expect(await listLabMarkers(h.db, { to: "2026-11-19" })).toHaveLength(1);
    expect(await listLabMarkers(h.db, { from: "2027-01-01" })).toEqual([]);
  });

  it("não lista marcadores substituídos", async () => {
    const { withClient } = await import("../helpers/db.js");
    await withClient(tdb.ownerUrl, async (c) => {
      const ids = await c.query<{ id: string }>(
        "select id from factos.lab_marker where marker in ('Glicose','Colesterol total') order by marker",
      );
      await c.query("update factos.lab_marker set superseded_by = $2 where id = $1", [
        ids.rows[0]?.id,
        ids.rows[1]?.id,
      ]);
    });
    expect(await listLabMarkers(h.db, {})).toHaveLength(2);
  });

  it("confirmar inexistente dá NOT_FOUND", async () => {
    const e = await erroDe(confirmDocument(h.db, ctx, "00000000-0000-4000-8000-000000000000"));
    expect(e.code).toBe("NOT_FOUND");
  });

  it("confirmar id inválido dá VALIDATION", async () => {
    expect((await erroDe(confirmDocument(h.db, ctx, "abc"))).code).toBe("VALIDATION");
  });

  it("registerExtraction: documento inexistente e extração inválida", async () => {
    const e = await erroDe(
      registerExtraction(h.db, ctx, {
        document_id: "00000000-0000-4000-8000-000000000000",
        model: "m",
        prompt_version: "v1",
        raw: EXTRACAO,
      }),
    );
    expect(e.code).toBe("NOT_FOUND");
    const docId = await insertDocument(h.db);
    const e2 = await erroDe(
      registerExtraction(h.db, ctx, {
        document_id: docId,
        model: "m",
        prompt_version: "v1",
        raw: { markers: "x" },
      }),
    );
    expect(e2.code).toBe("VALIDATION");
  });

  it("registerExtraction num documento já confirmado dá INVALID_STATE", async () => {
    const docId = await insertDocument(h.db);
    const input = { document_id: docId, model: "m", prompt_version: "v1", raw: EXTRACAO };
    await registerExtraction(h.db, ctx, input);
    await confirmDocument(h.db, ctx, docId);
    expect((await erroDe(registerExtraction(h.db, ctx, input))).code).toBe("INVALID_STATE");
  });

  it("confirmDocument usa a extração mais recente", async () => {
    const docId = await insertDocument(h.db);
    await registerExtraction(h.db, ctx, {
      document_id: docId,
      model: "m",
      prompt_version: "v1",
      raw: { ...EXTRACAO, markers: [{ marker: "Antigo", value: 1, unit: "u" }] },
    });
    await registerExtraction(h.db, ctx, {
      document_id: docId,
      model: "m",
      prompt_version: "v2",
      raw: { ...EXTRACAO, markers: [{ marker: "Novo", value: 2, unit: "u" }] },
    });
    await confirmDocument(h.db, ctx, docId);
    expect((await listLabMarkers(h.db, { marker: "Novo" })).length).toBe(1);
    expect((await listLabMarkers(h.db, { marker: "Antigo" })).length).toBe(0);
  });
});

describe("saveDailyInsight", () => {
  it("grava em derivados e não toca em factos", async () => {
    const antes = await contagensFactos(h.db);
    const r = await saveDailyInsight(h.db, ctx, {
      day: "2026-12-14",
      sentence: "Hoje a recuperação está acima da tua média.",
      model: "modelo-ficticio",
      per_metric: { hrv: "estável" },
    });
    const linha = await h.db.query<{ sentence: string; model: string }>(
      "select sentence, model from derivados.daily_insight where id = $1",
      [r.id],
    );
    expect(linha.rows[0]?.model).toBe("modelo-ficticio");
    expect(await contagensFactos(h.db)).toEqual(antes);
  });

  it("valida a entrada", async () => {
    const e = await erroDe(
      saveDailyInsight(h.db, ctx, { day: "ontem", sentence: "x", model: "m" }),
    );
    expect(e.code).toBe("VALIDATION");
  });
});

describe("auditoria", () => {
  it("uma linha por escrita, só com nomes e sem valores", async () => {
    const antes = await contar(h.db, "sistema.audit_log");
    const texto = "texto-secreto-da-nota-9f3a";
    await recordMeasurement(h.db, ctx, {
      type: "blood_pressure",
      values: { systolic_mmhg: 140, diastolic_mmhg: 90 },
      measured_at: "2026-05-05T05:05:05Z",
    });
    await saveNote(h.db, ctx, { text: texto, topic: "tema-secreto-1" });
    await saveDailyInsight(h.db, ctx, {
      day: "2026-12-13",
      sentence: "frase-secreta-777",
      model: "m",
    });
    expect(await contar(h.db, "sistema.audit_log")).toBe(antes + 3);

    const rows = await h.db.query<Record<string, unknown>>(
      "select * from sistema.audit_log order by id desc limit 3",
    );
    for (const r of rows.rows) {
      expect(r["result"]).toBe("ok");
      expect(r["channel"]).toBe("mcp");
      const { entity_id, at, ...resto } = r;
      void at;
      const txt = JSON.stringify(resto);
      expect(txt).not.toContain("140");
      expect(txt).not.toContain(texto);
      expect(txt).not.toContain("secret");
      expect(String(entity_id)).not.toContain(texto);
      expect(r["fields"]).toBeInstanceOf(Array);
    }
    const bp = rows.rows.find((r) => r["action"] === "record_measurement");
    expect(bp?.["fields"]).toEqual(
      expect.arrayContaining(["type", "values", "measured_at", "origin"]),
    );
    expect(bp?.["entity"]).toBe("measurement");
  });

  it("o papel da aplicação não pode apagar nem alterar o audit_log", async () => {
    await expect(h.db.query("delete from sistema.audit_log")).rejects.toMatchObject({
      code: "42501",
    });
    await expect(h.db.query("update sistema.audit_log set result = 'ok'")).rejects.toMatchObject({
      code: "42501",
    });
  });

  it("rejeições ficam registadas como rejected", async () => {
    const docId = await insertDocument(h.db);
    await erroDe(confirmDocument(h.db, ctx, docId));
    const r = await h.db.query<{ result: string; action: string }>(
      "select result, action from sistema.audit_log where entity_id = $1",
      [docId],
    );
    expect(r.rows).toEqual([{ result: "rejected", action: "confirm_document" }]);
  });
});
