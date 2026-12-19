// Corte real pelos tetos do dossiê (5000 medições por tipo, 2000 mudanças de suplementos), de ponta
// a ponta: dados em SQL, recolha, PDF e aviso visível. Base própria: enche tabelas com milhares de linhas.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { collectDossierData, dossierInput } from "../../../src/domain/dossier/data.js";
import { LABELS } from "../../../src/domain/dossier/i18n.js";
import { renderDossierPdf } from "../../../src/domain/dossier/pdf.js";
import { connectWithRetry, createMigratedDatabase, type TestDatabase } from "../../helpers/db.js";
import { AGORA, openAppDb } from "../../helpers/domain.js";
import { pdfText } from "../../helpers/pdf-text.js";

let tdb: TestDatabase;
let h: ReturnType<typeof openAppDb>;

beforeAll(async () => {
  tdb = await createMigratedDatabase();
  h = openAppDb(tdb.appUrl);
  const c = await connectWithRetry(tdb.ownerUrl);
  try {
    // 5100 glicemias (uma por minuto) em dezembro de 2026.
    await c.query(
      `insert into factos.measurement (type, values, measured_at, origin)
       select 'glucose', jsonb_build_object('mg_dl', 80 + (g % 40)),
              timestamptz '2026-12-01 00:00:00+00' + g * interval '1 minute', 'voz'
         from generate_series(1, 5100) g`,
    );
    // 2100 mudanças de dose de um suplemento (um dia só: a ordem é por data e nome).
    const s = await c.query<{ id: string }>(
      "insert into factos.supplement (name, started_on, origin) values ('Magnésio', '2026-01-01', 'voz') returning id",
    );
    await c.query(
      `insert into factos.supplement_change (supplement_id, change_type, field, before, after, effective_date, origin)
       select $1, 'dose', 'dose', to_jsonb(g::text || ' mg'), to_jsonb((g + 1)::text || ' mg'),
              date '2026-06-01' + (g % 150), 'voz'
         from generate_series(1, 2100) g`,
      [s.rows[0]!.id],
    );
  } finally {
    await c.end();
  }
}, 120_000);
afterAll(async () => {
  await h.pool.end();
  await tdb.drop();
});

describe("tetos do dossiê", () => {
  it("corta de facto em 5000 medições e 2000 mudanças, marca os cortes e o PDF avisa", async () => {
    const d = await collectDossierData(
      h.db,
      dossierInput.parse({
        from: "2026-01-01",
        to: "2026-12-14",
        sections: ["measurements", "supplements"],
      }),
      AGORA,
    );
    const glicemia = d.measurements?.find((g) => g.type === "glucose");
    expect(glicemia?.truncated).toBe(true);
    expect(glicemia?.rows).toHaveLength(5000);
    expect(d.supplements?.changes_truncated).toBe(true);
    expect(d.supplements?.changes).toHaveLength(2000);

    const texto = (await pdfText(await renderDossierPdf(d))).replace(/\s+/g, " ");
    const avisos = texto.split(LABELS.pt.truncatedRows).length - 1;
    // Um aviso na glicemia e outro nas mudanças de suplementos.
    expect(avisos).toBeGreaterThanOrEqual(2);
  }, 120_000);
});
