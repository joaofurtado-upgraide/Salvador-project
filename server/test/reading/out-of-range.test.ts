/* eslint-disable @typescript-eslint/no-explicit-any */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createReadTrigger } from "../../src/domain/reading/trigger.js";
import { FakeLlmClient } from "../../src/llm/fake.js";
import { MemoryOriginalStore } from "../../src/store/memory.js";
import { createMigratedDatabase, type TestDatabase } from "../helpers/db.js";
import { openAppDb } from "../helpers/domain.js";
import { criarCliente } from "../helpers/read-tools.js";
import { extracao, marcador, pdfBytes } from "./fixtures.js";

let tdb: TestDatabase;
let h: ReturnType<typeof openAppDb>;
const store = new MemoryOriginalStore();

beforeAll(async () => {
  tdb = await createMigratedDatabase();
  h = openAppDb(tdb.appUrl);
});
afterAll(async () => {
  await h.pool.end();
  await tdb.drop();
});

describe("uma só regra de fora da referência em todas as ferramentas", () => {
  it("só 'H' sem referência numérica conta igual em todo o lado; '<200' com ref_high 150 não conta", async () => {
    const llm = new FakeLlmClient(
      extracao({
        markers: [
          marcador(), // normal
          marcador({
            printed_name: "Colesterol LDL",
            key: "colesterol_ldl",
            printed_value: "131",
            value: 131,
            unit: "mg/dL",
            ref_printed: null,
            ref_low: null,
            ref_high: null,
            lab_flag: "H",
          }),
          marcador({
            printed_name: "PCR",
            key: "hs_crp",
            printed_value: "<200",
            value: 200,
            comparator: "<",
            unit: "mg/L",
            ref_printed: "< 150",
            ref_low: null,
            ref_high: 150,
            lab_flag: "H",
          }),
        ],
      }),
    );
    const gancho = createReadTrigger({ db: h.db, store, llm, model: "m" });
    const cliente = criarCliente(h.db, undefined, { store, onDocumentStored: gancho });
    const up = await cliente.chamar("upload_document", {
      filename: "x.pdf",
      mime_type: "application/pdf",
      content_base64: Buffer.from(pdfBytes()).toString("base64"),
    });
    const id = up.body.result.structuredContent.document_id as string;
    await vi.waitFor(
      async () =>
        expect(
          (
            await h.db.query<any>(
              "select status from factos.document_status where document_id = $1",
              [id],
            )
          ).rows[0].status,
        ).toBe("pending"),
      { timeout: 5000 },
    );

    const dossie = (
      await h.db.query<any>("select flags from factos.document_status where document_id=$1", [id])
    ).rows[0].flags;
    expect(dossie.out_of_range_count).toBe(1);

    const gd = (await cliente.chamar("get_document", { id })).body.result.structuredContent;
    expect(gd.markers.filter((m: any) => m.out_of_range !== null)).toHaveLength(1);
    // get_document dá o que o confirm_document precisa
    expect(gd.markers.map((m: any) => m.index)).toEqual([0, 1, 2]);
    expect(gd.markers[2]).toMatchObject({ comparator: "<", printed_name: "PCR" });
    expect(Array.isArray(gd.markers[0].flags)).toBe(true);

    const ld = (await cliente.chamar("list_documents", {})).body.result.structuredContent;
    expect(ld.documents.find((d: any) => d.id === id).out_of_range_count).toBe(1);

    const aceitar = gd.markers.filter((m: any) => m.flags.length > 0).map((m: any) => m.index);
    const c = (
      await cliente.chamar("confirm_document", {
        document_id: id,
        extraction_id: gd.extraction_id,
        accept_flagged: aceitar,
      })
    ).body.result.structuredContent;
    expect(c.out_of_range).toBe(1);
    expect(c.confirmation_pt).toContain("1 fora da referência");

    const gd2 = (await cliente.chamar("get_document", { id })).body.result.structuredContent;
    expect(gd2.markers_source).toBe("confirmados");
    expect(gd2.markers.filter((m: any) => m.out_of_range !== null)).toHaveLength(1);

    const ld2 = (await cliente.chamar("list_documents", {})).body.result.structuredContent;
    expect(ld2.documents.find((d: any) => d.id === id).out_of_range_count).toBe(1);

    const gl = (await cliente.chamar("get_labs", { view: "history" })).body.result
      .structuredContent;
    expect(gl.out_of_range_count).toBe(1);
    const pcr = gl.labs.find((l: any) => l.marker === "hs_crp");
    expect(pcr).toMatchObject({ out_of_range: null, ref_status: "unknown" });
    expect(gl.labs.find((l: any) => l.marker === "colesterol_ldl")).toMatchObject({
      out_of_range: "high",
      ref_status: "high",
    });

    const rep = (
      await cliente.chamar("confirm_document", { document_id: id, extraction_id: gd.extraction_id })
    ).body.result.structuredContent;
    expect(rep.changed).toBe(false);
    expect(rep.out_of_range).toBe(1);
    expect(rep.confirmation_pt).toContain("1 fora da referência");
  });
});
