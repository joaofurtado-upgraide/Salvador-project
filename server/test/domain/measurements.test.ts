import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DomainError } from "../../src/domain/errors.js";
import { recordMeasurement } from "../../src/domain/measurements.js";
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
