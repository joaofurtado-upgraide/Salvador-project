// QR7: as ferramentas de leitura ficam abaixo de 100 000 caracteres com dados de pior caso
// (textos longos), por construção e não pelo número de linhas.
/* eslint-disable @typescript-eslint/no-explicit-any */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createMigratedDatabase, withClient, type TestDatabase } from "../helpers/db.js";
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

const tamanhos = (r: any) => [
  JSON.stringify(r.body.result.structuredContent).length,
  r.body.result.content[0].text.length,
];

describe("tamanho no pior caso", () => {
  it("get_labs history com milhares de linhas de texto longo: trunca e fica abaixo de 100 000", async () => {
    const doc = await insertDocument(h.db, "grande.pdf");
    await withClient(tdb.ownerUrl, async (c) => {
      await c.query(
        `insert into factos.document_status (document_id, status, doc_date, lab, confirmed_at)
         values ($1, 'confirmed', '2020-01-01', repeat('L', 120), now())`,
        [doc],
      );
      await c.query(
        `insert into factos.lab_marker
           (document_id, marker, value, value_text, unit_original, ref_text, collected_on, confirmed_at)
         select $1, 'marcador_' || (g % 400), g, repeat('v', 200), repeat('u', 50),
                repeat('r', 200), date '2020-01-01' + (g / 400), now()
           from generate_series(0, 2999) g`,
        [doc],
      );
    });
    const r = await cliente.chamar("get_labs", { view: "history" });
    const sc = r.body.result.structuredContent;
    expect(sc.truncated).toBe(true);
    expect(sc.count).toBe(sc.labs.length);
    expect(sc.count).toBeGreaterThan(0);
    for (const t of tamanhos(r)) expect(t).toBeLessThan(100_000);
    // ficam as colheitas mais recentes
    const datas = sc.labs.map((l: any) => l.collected_on).sort();
    expect(datas.at(-1)).toBe("2020-01-08"); // 2020-01-01 + 2999/400 = +7 dias
  });

  it("get_measurements com 400 linhas e notas de 500 caracteres: trunca e fica abaixo de 100 000", async () => {
    await withClient(tdb.ownerUrl, (c) =>
      c.query(
        `insert into factos.measurement (type, values, measured_at, note, origin)
         select 'blood_pressure',
                '{"systolic_mmhg":140.5,"diastolic_mmhg":85.5,"pulse_bpm":100}'::jsonb,
                timestamptz '2026-12-14 08:00+00' - (g || ' minutes')::interval,
                repeat('n', 500), 'voz'
           from generate_series(0, 399) g`,
      ),
    );
    const r = await cliente.chamar("get_measurements", {
      type: "blood_pressure",
      from: "2026-12-01",
      to: "2026-12-14",
    });
    const sc = r.body.result.structuredContent;
    expect(sc.count).toBe(400);
    expect(sc.truncated).toBe(true);
    expect(sc.measurements.length).toBeLessThan(300);
    const ts = sc.measurements.map((m: any) => m.measured_at);
    expect(ts).toEqual([...ts].sort());
    expect(ts.at(-1)).toBe("2026-12-14T08:00:00.000Z"); // a mais recente fica
    for (const t of tamanhos(r)) expect(t).toBeLessThan(100_000);
  });

  it("get_supplement_changes com 250 mudanças de valores longos: trunca e fica abaixo de 100 000", async () => {
    await withClient(tdb.ownerUrl, async (c) => {
      const s = await c.query<{ id: string }>(
        `insert into factos.supplement (name, started_on, origin)
         values (repeat('S', 120), '2020-01-01', 'seed') returning id`,
      );
      await c.query(
        `insert into factos.supplement_change
           (supplement_id, change_type, field, before, after, effective_date, origin)
         select $1, 'dose', 'dose', jsonb_build_object('dose', repeat('a', 400)),
                jsonb_build_object('dose', repeat('b', 400)), date '2020-01-01' + g, 'seed'
           from generate_series(0, 299) g`,
        [s.rows[0]!.id],
      );
    });
    const r = await cliente.chamar("get_supplement_changes", {});
    const sc = r.body.result.structuredContent;
    expect(sc.truncated).toBe(true);
    expect(sc.count).toBe(sc.changes.length);
    const datas = sc.changes.map((c: any) => c.effective_date);
    expect(datas).toEqual([...datas].sort());
    expect(datas.at(-1)).toBe("2020-10-26"); // a mais recente fica (2020-01-01 + 299)
    for (const t of tamanhos(r)) expect(t).toBeLessThan(100_000);
  });
});
