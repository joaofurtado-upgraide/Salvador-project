import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DomainError } from "../../src/domain/errors.js";
import { measurementConfirmationPt, recordMeasurement } from "../../src/domain/measurements.js";
import { createMigratedDatabase, type TestDatabase } from "../helpers/db.js";
import { AGORA, ctx, openAppDb } from "../helpers/domain.js";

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

async function rejeita(p: Promise<unknown>, code: string) {
  const e = await p.then(
    () => null,
    (x: unknown) => x,
  );
  expect(e).toBeInstanceOf(DomainError);
  expect((e as DomainError).code).toBe(code);
}

describe("recordMeasurement", () => {
  it("grava tensão arterial com proveniência e devolve a linha", async () => {
    const m = await recordMeasurement(h.db, ctx, {
      type: "blood_pressure",
      values: { systolic_mmhg: 140, diastolic_mmhg: 90, pulse_bpm: 70 },
    });
    expect(m.type).toBe("blood_pressure");
    expect(m.origin).toBe("voz");
    expect(m.values).toEqual({ systolic_mmhg: 140, diastolic_mmhg: 90, pulse_bpm: 70 });
    expect(new Date(m.measured_at).toISOString()).toBe(AGORA.toISOString());
    expect(m.created_at).toBeTruthy();
    expect(m.id).toBeTruthy();
  });

  it("aceita origem e hora explícitas", async () => {
    const m = await recordMeasurement(h.db, ctx, {
      type: "weight",
      values: { kg: 80.5 },
      origin: "atalho",
      measured_at: "2026-12-01T08:00:00.000Z",
      note: "em jejum",
    });
    expect(m.origin).toBe("atalho");
    expect(new Date(m.measured_at).toISOString()).toBe("2026-12-01T08:00:00.000Z");
    expect(m.note).toBe("em jejum");
  });

  it("rejeita measured_at no futuro (mais de 5 minutos), com mensagem em português", async () => {
    const e = await recordMeasurement(h.db, ctx, {
      type: "weight",
      values: { kg: 71.1 },
      measured_at: "2026-12-14T10:06:00.000Z",
    }).then(
      () => null,
      (x: unknown) => x,
    );
    expect(e).toBeInstanceOf(DomainError);
    expect((e as DomainError).code).toBe("VALIDATION");
    expect((e as DomainError).message).toMatch(/futuro/);
    const ok = await recordMeasurement(h.db, ctx, {
      type: "weight",
      values: { kg: 71.2 },
      measured_at: "2026-12-14T10:04:00.000Z",
    });
    expect(new Date(ok.measured_at).toISOString()).toBe("2026-12-14T10:04:00.000Z");
  });

  it("valida intervalos e tipos", async () => {
    const maus: unknown[] = [
      { type: "blood_pressure", values: { systolic_mmhg: 59, diastolic_mmhg: 40 } },
      { type: "blood_pressure", values: { systolic_mmhg: 261, diastolic_mmhg: 90 } },
      { type: "blood_pressure", values: { systolic_mmhg: 120, diastolic_mmhg: 29 } },
      { type: "blood_pressure", values: { systolic_mmhg: 120, diastolic_mmhg: 161 } },
      { type: "blood_pressure", values: { systolic_mmhg: 90, diastolic_mmhg: 90 } },
      { type: "blood_pressure", values: { systolic_mmhg: 120, diastolic_mmhg: 80, pulse_bpm: 24 } },
      { type: "weight", values: { kg: 19.9 } },
      { type: "weight", values: { kg: 401 } },
      { type: "glucose", values: { mg_dl: 19 } },
      { type: "glucose", values: { mg_dl: 601 } },
      { type: "body_temperature", values: { celsius: 29.9 } },
      { type: "body_temperature", values: { celsius: 45.1 } },
      { type: "heart_rate", values: { bpm: 24 } },
      { type: "heart_rate", values: { bpm: 251 } },
      { type: "weight", values: { mg_dl: 90 } },
      { type: "desconhecido", values: {} },
    ];
    for (const m of maus) await rejeita(recordMeasurement(h.db, ctx, m), "VALIDATION");
  });

  it("aceita os limites", async () => {
    await recordMeasurement(h.db, ctx, { type: "glucose", values: { mg_dl: 20 } });
    await recordMeasurement(h.db, ctx, { type: "body_temperature", values: { celsius: 45 } });
    await recordMeasurement(h.db, ctx, { type: "heart_rate", values: { bpm: 25 } });
  });

  it("rejeita duplicados a menos de 10 minutos, mas não fora da janela", async () => {
    const v = { kg: 77 };
    await recordMeasurement(h.db, ctx, {
      type: "weight",
      values: v,
      measured_at: "2026-11-01T08:00:00Z",
    });
    await rejeita(
      recordMeasurement(h.db, ctx, {
        type: "weight",
        values: v,
        measured_at: "2026-11-01T08:09:00Z",
      }),
      "DUPLICATE",
    );
    await recordMeasurement(h.db, ctx, {
      type: "weight",
      values: v,
      measured_at: "2026-11-01T08:11:00Z",
    });
    await recordMeasurement(h.db, ctx, {
      type: "weight",
      values: { kg: 77.5 },
      measured_at: "2026-11-01T08:12:00Z",
    });
  });

  it("não conta como duplicado uma medição substituída", async () => {
    const a = await recordMeasurement(h.db, ctx, {
      type: "heart_rate",
      values: { bpm: 61 },
      measured_at: "2026-10-01T08:00:00Z",
    });
    const b = await recordMeasurement(h.db, ctx, {
      type: "heart_rate",
      values: { bpm: 62 },
      measured_at: "2026-10-01T08:30:00Z",
    });
    await tdb_owner_supersede(a.id, b.id);
    await recordMeasurement(h.db, ctx, {
      type: "heart_rate",
      values: { bpm: 61 },
      measured_at: "2026-10-01T08:02:00Z",
    });
  });

  it("cmHg: '14/8, pulso 58' grava 140/80 mmHg e guarda o original", async () => {
    const m = await recordMeasurement(h.db, ctx, {
      type: "blood_pressure",
      values: { unit: "cmHg", systolic_mmhg: 14, diastolic_mmhg: 8, pulse_bpm: 58 },
      measured_at: "2026-12-14T09:12:00Z",
    });
    expect(m.values).toEqual({ systolic_mmhg: 140, diastolic_mmhg: 80, pulse_bpm: 58 });
    expect(m.original).toEqual({ unit: "cmHg", systolic: 14, diastolic: 8 });
    const linha = await h.db.query<{ original: unknown }>(
      "select original from factos.measurement where id = $1",
      [m.id],
    );
    expect(linha.rows[0]?.original).toEqual({ unit: "cmHg", systolic: 14, diastolic: 8 });
  });

  it("cmHg com decimais converte sem ruído de vírgula flutuante", async () => {
    const m = await recordMeasurement(h.db, ctx, {
      type: "blood_pressure",
      values: { unit: "cmHg", systolic_mmhg: 12.3, diastolic_mmhg: 7.7 },
      measured_at: "2026-12-14T09:13:00Z",
    });
    expect(m.values).toEqual({ systolic_mmhg: 123, diastolic_mmhg: 77 });
  });

  it("cmHg '14/18' é recusado depois da conversão, com mensagem clara", async () => {
    const e = await recordMeasurement(h.db, ctx, {
      type: "blood_pressure",
      values: { unit: "cmHg", systolic_mmhg: 14, diastolic_mmhg: 18 },
    }).then(
      () => null,
      (x: unknown) => x,
    );
    expect(e).toBeInstanceOf(DomainError);
    expect((e as DomainError).code).toBe("VALIDATION");
    expect((e as DomainError).message).toContain(
      "A diastólica não pode ser maior do que a sistólica.",
    );
  });

  it("os intervalos aplicam-se aos valores convertidos", async () => {
    const maus: unknown[] = [
      { type: "blood_pressure", values: { unit: "cmHg", systolic_mmhg: 140, diastolic_mmhg: 80 } },
      { type: "blood_pressure", values: { unit: "cmHg", systolic_mmhg: 5.9, diastolic_mmhg: 4 } },
      { type: "blood_pressure", values: { unit: "cmHg", systolic_mmhg: 26.1, diastolic_mmhg: 8 } },
      { type: "blood_pressure", values: { unit: "mmHg", systolic_mmhg: 14, diastolic_mmhg: 8 } },
      { type: "blood_pressure", values: { unit: "kPa", systolic_mmhg: 140, diastolic_mmhg: 80 } },
    ];
    for (const m of maus) await rejeita(recordMeasurement(h.db, ctx, m), "VALIDATION");
  });

  it("mmHg direto (com ou sem unit) não tem original", async () => {
    const a = await recordMeasurement(h.db, ctx, {
      type: "blood_pressure",
      values: { systolic_mmhg: 131, diastolic_mmhg: 81 },
      measured_at: "2026-12-14T08:00:00Z",
    });
    const b = await recordMeasurement(h.db, ctx, {
      type: "blood_pressure",
      values: { unit: "mmHg", systolic_mmhg: 132, diastolic_mmhg: 82 },
      measured_at: "2026-12-14T08:20:00Z",
    });
    expect(a.original).toBeNull();
    expect(b.original).toBeNull();
    expect(b.values).toEqual({ systolic_mmhg: 132, diastolic_mmhg: 82 });
    const w = await recordMeasurement(h.db, ctx, { type: "weight", values: { kg: 79.5 } });
    expect(w.original).toBeNull();
  });

  it("a deteção de duplicados usa os valores convertidos", async () => {
    const t = "2026-11-20T08:00:00Z";
    await recordMeasurement(h.db, ctx, {
      type: "blood_pressure",
      values: { unit: "cmHg", systolic_mmhg: 13, diastolic_mmhg: 9 },
      measured_at: t,
    });
    await rejeita(
      recordMeasurement(h.db, ctx, {
        type: "blood_pressure",
        values: { systolic_mmhg: 130, diastolic_mmhg: 90 },
        measured_at: t,
      }),
      "DUPLICATE",
    );
  });

  it("measurementConfirmationPt: frase pronta a ler, hora de Lisboa", () => {
    expect(
      measurementConfirmationPt({
        type: "blood_pressure",
        values: { systolic_mmhg: 140, diastolic_mmhg: 80, pulse_bpm: 58 },
        measured_at: new Date("2026-12-14T09:12:00Z"),
        origin: "voz",
      }),
    ).toBe("Tensão 140/80 mmHg, pulso 58, registada a 14/12/2026 às 09:12 (origem: voz).");
    expect(
      measurementConfirmationPt({
        type: "blood_pressure",
        values: { systolic_mmhg: 120, diastolic_mmhg: 70 },
        measured_at: new Date("2026-07-01T08:05:00Z"),
        origin: "atalho",
      }),
    ).toBe("Tensão 120/70 mmHg, registada a 01/07/2026 às 09:05 (origem: atalho).");
    expect(
      measurementConfirmationPt({
        type: "weight",
        values: { kg: 80.5 },
        measured_at: new Date("2026-12-14T09:12:00Z"),
        origin: "voz",
      }),
    ).toBe("Peso 80,5 kg, registado a 14/12/2026 às 09:12 (origem: voz).");
    expect(
      measurementConfirmationPt({
        type: "body_temperature",
        values: { celsius: 36.6 },
        measured_at: new Date("2026-12-14T09:12:00Z"),
        origin: "voz",
      }),
    ).toBe("Temperatura corporal 36,6 °C, registada a 14/12/2026 às 09:12 (origem: voz).");
  });

  it("measurementConfirmationPt: cmHg acrescenta o que foi dito, com vírgula decimal", () => {
    expect(
      measurementConfirmationPt({
        type: "blood_pressure",
        values: { systolic_mmhg: 140, diastolic_mmhg: 85, pulse_bpm: 58 },
        original: { unit: "cmHg", systolic: 14, diastolic: 8.5 },
        measured_at: new Date("2026-12-14T09:12:00Z"),
        origin: "voz",
      }),
    ).toBe(
      "Tensão 140/85 mmHg (dito: 14/8,5 cmHg), pulso 58, registada a 14/12/2026 às 09:12 (origem: voz).",
    );
  });

  it("audita só nomes de campos, incluindo original quando há conversão", async () => {
    await recordMeasurement(h.db, ctx, {
      type: "blood_pressure",
      values: { unit: "cmHg", systolic_mmhg: 15, diastolic_mmhg: 9 },
      measured_at: "2026-12-14T07:00:00Z",
    });
    const conv = await h.db.query<{ fields: string[] }>(
      "select fields from sistema.audit_log where action = 'record_measurement' and result = 'ok' order by id desc limit 1",
    );
    expect(conv.rows[0]?.fields).toContain("original");
    expect(JSON.stringify(conv.rows[0])).not.toMatch(/150|cmHg/);
    await recordMeasurement(h.db, ctx, {
      type: "blood_pressure",
      values: { systolic_mmhg: 151, diastolic_mmhg: 91 },
      measured_at: "2026-12-14T07:30:00Z",
    });
    const semConv = await h.db.query<{ fields: string[] }>(
      "select fields from sistema.audit_log where action = 'record_measurement' and result = 'ok' order by id desc limit 1",
    );
    expect(semConv.rows[0]?.fields).not.toContain("original");
  });

  it("audita ok e rejected, sem valores", async () => {
    const antes = await h.db.query<{ n: string }>(
      "select count(*)::text n from sistema.audit_log where action = 'record_measurement'",
    );
    await rejeita(
      recordMeasurement(h.db, ctx, { type: "weight", values: { kg: 1 } }),
      "VALIDATION",
    );
    const r = await h.db.query<{ result: string; entity: string; fields: string[] }>(
      "select result, entity, fields from sistema.audit_log where action = 'record_measurement' order by id desc limit 1",
    );
    expect(r.rows[0]?.result).toBe("rejected");
    const depois = await h.db.query<{ n: string }>(
      "select count(*)::text n from sistema.audit_log where action = 'record_measurement'",
    );
    expect(Number(depois.rows[0]?.n)).toBe(Number(antes.rows[0]?.n) + 1);
  });
});

async function tdb_owner_supersede(velho: string, novo: string) {
  const { withClient } = await import("../helpers/db.js");
  await withClient(tdb.ownerUrl, (c) =>
    c.query("update factos.measurement set superseded_by = $2 where id = $1", [velho, novo]),
  );
}
