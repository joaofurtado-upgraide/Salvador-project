import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DomainError } from "../../src/domain/errors.js";
import { saveNote } from "../../src/domain/notes.js";
import { updateProfile } from "../../src/domain/profile.js";
import { createMigratedDatabase, type TestDatabase } from "../helpers/db.js";
import { contagensFactos, contar, ctx, openAppDb } from "../helpers/domain.js";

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

async function erroDe(p: Promise<unknown>): Promise<DomainError> {
  const e = await p.then(
    () => null,
    (x: unknown) => x,
  );
  expect(e).toBeInstanceOf(DomainError);
  return e as DomainError;
}

describe("saveNote com fontes", () => {
  it("grava as fontes em arquivo.note.sources e não toca em factos", async () => {
    const antes = await contagensFactos(h.db);
    const sources = [{ title: "Estudo fictício", url: "https://exemplo.pt/estudo" }];
    const n = await saveNote(h.db, ctx, { text: "interação A com B", sources });
    const r = await h.db.query<{ sources: unknown }>(
      "select sources from arquivo.note where id = $1",
      [n.id],
    );
    expect(r.rows[0]?.sources).toEqual(sources);
    expect(await contagensFactos(h.db)).toEqual(antes);
  });

  it("sem fontes grava lista vazia; recusa url não https e mais de 10 fontes", async () => {
    const n = await saveNote(h.db, ctx, { text: "sem fontes" });
    const r = await h.db.query<{ sources: unknown }>(
      "select sources from arquivo.note where id = $1",
      [n.id],
    );
    expect(r.rows[0]?.sources).toEqual([]);
    const mau = await erroDe(
      saveNote(h.db, ctx, { text: "x", sources: [{ title: "t", url: "http://exemplo.pt" }] }),
    );
    expect(mau.code).toBe("VALIDATION");
    const muitas = Array.from({ length: 11 }, (_, i) => ({
      title: `t${i}`,
      url: "https://exemplo.pt",
    }));
    expect((await erroDe(saveNote(h.db, ctx, { text: "x", sources: muitas }))).code).toBe(
      "VALIDATION",
    );
  });

  it("recusa texto com mais de 5000 caracteres", async () => {
    expect((await erroDe(saveNote(h.db, ctx, { text: "a".repeat(5001) }))).code).toBe("VALIDATION");
  });
});

describe("updateProfile", () => {
  it("cria o perfil se não existir, com origem voz", async () => {
    const r = await updateProfile(h.db, ctx, {
      birth_date: "1960-05-01",
      sex: "M",
      height_cm: 175,
      weight_kg: 82.5,
    });
    expect(r.changed).toBe(true);
    expect(r.changed_fields.sort()).toEqual(["birth_date", "height_cm", "sex", "weight_kg"]);
    const p = await h.db.query<Record<string, unknown>>(
      "select birth_date::text as birth_date, sex, height_cm, weight_kg, origin from factos.profile where id = 1",
    );
    expect(p.rows[0]).toEqual({
      birth_date: "1960-05-01",
      sex: "M",
      height_cm: 175,
      weight_kg: 82.5,
      origin: "voz",
    });
  });

  it("atualiza só os campos enviados e audita só nomes de campos", async () => {
    const r = await updateProfile(h.db, ctx, { weight_kg: 80, goals: "dormir melhor" });
    expect(r.changed_fields.sort()).toEqual(["goals", "weight_kg"]);
    const p = await h.db.query<Record<string, unknown>>(
      "select sex, weight_kg, goals from factos.profile where id = 1",
    );
    expect(p.rows[0]).toEqual({ sex: "M", weight_kg: 80, goals: "dormir melhor" });
    const a = await h.db.query<{ fields: string[]; result: string }>(
      "select fields, result from sistema.audit_log where action = 'update_profile' order by id desc limit 1",
    );
    expect(a.rows[0]?.result).toBe("ok");
    expect([...(a.rows[0]?.fields ?? [])].sort()).toEqual(["goals", "weight_kg"]);
    expect(JSON.stringify(a.rows[0])).not.toContain("dormir");
  });

  it("sem mudanças devolve changed false e não altera updated_at", async () => {
    const antes = await h.db.query<{ u: string }>(
      "select updated_at::text as u from factos.profile where id = 1",
    );
    const r = await updateProfile(h.db, ctx, { weight_kg: 80, sex: "M" });
    expect(r.changed).toBe(false);
    expect(r.changed_fields).toEqual([]);
    const depois = await h.db.query<{ u: string }>(
      "select updated_at::text as u from factos.profile where id = 1",
    );
    expect(depois.rows[0]).toEqual(antes.rows[0]);
    const vazio = await updateProfile(h.db, ctx, {});
    expect(vazio.changed).toBe(false);
  });

  it("acrescenta medicação (origem voz) e pára-a sem apagar", async () => {
    const r = await updateProfile(h.db, ctx, {
      medication_add: [
        { name: "Fictiprilo", dose: "5 mg", schedule: "manhã", started_on: "2026-01-10" },
      ],
    });
    expect(r.changed).toBe(true);
    expect(r.medication_added).toHaveLength(1);
    const id = r.medication_added[0]?.id as string;
    const m = await h.db.query<Record<string, unknown>>(
      "select name, dose, schedule, started_on::text as started_on, stopped_on, origin from factos.medication where id = $1",
      [id],
    );
    expect(m.rows[0]).toEqual({
      name: "Fictiprilo",
      dose: "5 mg",
      schedule: "manhã",
      started_on: "2026-01-10",
      stopped_on: null,
      origin: "voz",
    });

    const p = await updateProfile(h.db, ctx, {
      medication_stop: [{ id, stopped_on: "2026-12-10" }],
    });
    expect(p.changed).toBe(true);
    expect(p.medication_stopped).toEqual([{ id, name: "Fictiprilo", stopped_on: "2026-12-10" }]);
    expect(await contar(h.db, "factos.medication")).toBe(1);
  });

  it("parar sem data usa hoje em Lisboa; parar o que já está parado não muda nada", async () => {
    const a = await updateProfile(h.db, ctx, {
      medication_add: [{ name: "Aspirina", dose: "100 mg", schedule: "almoço" }],
    });
    const id = a.medication_added[0]?.id as string;
    const s = await updateProfile(h.db, ctx, { medication_stop: [{ id }] });
    expect(s.medication_stopped[0]?.stopped_on).toBe("2026-12-14");
    const outra = await updateProfile(h.db, ctx, {
      medication_stop: [{ id, stopped_on: "2026-12-01" }],
    });
    expect(outra.changed).toBe(false);
    expect(outra.medication_stopped).toEqual([]);
    const m = await h.db.query<{ stopped_on: string }>(
      "select stopped_on::text as stopped_on from factos.medication where id = $1",
      [id],
    );
    expect(m.rows[0]?.stopped_on).toBe("2026-12-14");
  });

  it("id desconhecido dá NOT_FOUND e reverte tudo", async () => {
    const e = await erroDe(
      updateProfile(h.db, ctx, {
        goals: "não deve ficar",
        medication_stop: [{ id: "00000000-0000-4000-8000-000000000000" }],
      }),
    );
    expect(e.code).toBe("NOT_FOUND");
    const p = await h.db.query<{ goals: string }>("select goals from factos.profile where id = 1");
    expect(p.rows[0]?.goals).toBe("dormir melhor");
  });

  it("valida a entrada", async () => {
    expect((await erroDe(updateProfile(h.db, ctx, { sex: "" }))).code).toBe("VALIDATION");
    expect((await erroDe(updateProfile(h.db, ctx, { height_cm: -3 }))).code).toBe("VALIDATION");
    expect((await erroDe(updateProfile(h.db, ctx, { birth_date: "1960-13-45" }))).code).toBe(
      "VALIDATION",
    );
  });
});

describe("updateProfile: medication_add idempotente", () => {
  it("repetir a mesma medicação ativa (nome normalizado) não duplica e avisa no resumo", async () => {
    const base = { name: "Quimiprilo", dose: "5 mg", schedule: "de manhã" };
    const a = await updateProfile(h.db, ctx, { medication_add: [base] });
    expect(a.medication_added).toHaveLength(1);
    const b = await updateProfile(h.db, ctx, {
      medication_add: [
        { ...base, name: "  QUIMIPRILO " },
        { ...base, name: "Químiprilo" },
      ],
    });
    expect(b.changed).toBe(false);
    expect(b.medication_added).toEqual([]);
    expect(b.summary_pt).toContain("já estava na medicação ativa");
    const n = await h.db.query<{ n: string }>(
      "select count(*)::text as n from factos.medication where lower(name) like 'quimiprilo%'",
    );
    expect(n.rows[0]?.n).toBe("1");
  });

  it("duplicados no mesmo pedido só entram uma vez; depois de parada pode voltar a acrescentar", async () => {
    const base = { dose: "10 mg", schedule: "à noite" };
    const a = await updateProfile(h.db, ctx, {
      medication_add: [
        { name: "Atorvastatina", ...base },
        { name: "atorvastatina", ...base },
      ],
    });
    expect(a.medication_added).toHaveLength(1);
    const id = (a.medication_added[0] as { id: string }).id;
    await updateProfile(h.db, ctx, { medication_stop: [{ id }] });
    const c = await updateProfile(h.db, ctx, {
      medication_add: [{ name: "Atorvastatina", ...base }],
    });
    expect(c.medication_added).toHaveLength(1);
  });
});
