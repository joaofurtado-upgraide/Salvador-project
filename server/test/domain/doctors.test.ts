import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getDoctor, normalizarLingua, upsertDoctor } from "../../src/domain/doctors.js";
import { DomainError } from "../../src/domain/errors.js";
import { createMigratedDatabase, type TestDatabase } from "../helpers/db.js";
import { contar, ctx, openAppDb } from "../helpers/domain.js";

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

describe("upsertDoctor", () => {
  it("cria e depois atualiza o mesmo médico por nome normalizado + especialidade", async () => {
    const a = await upsertDoctor(h.db, ctx, {
      name: "Dra. Inês Álvares",
      specialty: "Cardiologia",
      language: "pt",
    });
    expect(a).toMatchObject({ created: true, changed: true });
    const b = await upsertDoctor(h.db, ctx, {
      name: "  dra.  ines   alvares ",
      specialty: "cardiologia",
      email: "Ines@Clinica.PT",
      clinic: "Clínica Fictícia",
    });
    expect(b).toMatchObject({ id: a.id, created: false, changed: true });
    expect(b.changed_fields.sort()).toEqual(["clinic", "email"]);
    expect(b.doctor.name).toBe("Dra. Inês Álvares");
    // O que foi omitido fica como estava.
    expect(await getDoctor(h.db, a.id)).toMatchObject({
      language: "pt",
      email: "ines@clinica.pt",
      clinic: "Clínica Fictícia",
    });
    const c = await upsertDoctor(h.db, ctx, {
      name: "dra. ines alvares",
      specialty: "cardiologia",
      email: "ines@clinica.pt",
    });
    expect(c).toMatchObject({ id: a.id, changed: false, changed_fields: [] });
    expect(await contar(h.db, "factos.doctor")).toBe(1);
  });

  it("a mesma pessoa com outra especialidade é outro médico", async () => {
    const r = await upsertDoctor(h.db, ctx, { name: "Dra. Ines Alvares", specialty: "geral" });
    expect(r.created).toBe(true);
    expect(await contar(h.db, "factos.doctor")).toBe(2);
  });

  it("corrige por id e recusa colisão com outro médico", async () => {
    const x = await upsertDoctor(h.db, ctx, { name: "Dr. Rui Fictício", specialty: "ortopedia" });
    const y = await upsertDoctor(h.db, ctx, { id: x.id, name: "Dr. Rui Fictício", language: "en" });
    expect(y).toMatchObject({ id: x.id, created: false, changed_fields: ["language"] });
    const colisao = await erroDe(
      upsertDoctor(h.db, ctx, { id: x.id, name: "Dra. Ines Alvares", specialty: "geral" }),
    );
    expect(colisao.code).toBe("DUPLICATE");
    expect(
      (
        await erroDe(
          upsertDoctor(h.db, ctx, { id: "00000000-0000-4000-8000-000000000000", name: "X" }),
        )
      ).code,
    ).toBe("NOT_FOUND");
  });

  it("valida língua e email", async () => {
    expect((await erroDe(upsertDoctor(h.db, ctx, { name: "A", language: "de" }))).code).toBe(
      "VALIDATION",
    );
    expect((await erroDe(upsertDoctor(h.db, ctx, { name: "A", email: "sem-arroba" }))).code).toBe(
      "VALIDATION",
    );
    expect((await erroDe(upsertDoctor(h.db, ctx, { name: " " }))).code).toBe("VALIDATION");
  });

  it("a auditoria só leva nomes de campos, nunca valores", async () => {
    await upsertDoctor(h.db, ctx, {
      name: "Dr. Auditoria",
      specialty: "geral",
      email: "audit@exemplo.pt",
    });
    const r = await h.db.query<{ fields: string[]; entity: string }>(
      "select fields, entity from sistema.audit_log where action = 'upsert_doctor' and result = 'ok' order by id desc limit 1",
    );
    expect(r.rows[0]).toEqual({ fields: ["name", "specialty", "email"], entity: "doctor" });
    const tudo = await h.db.query<{ t: string }>(
      "select audit_log::text as t from sistema.audit_log",
    );
    expect(tudo.rows.some((l) => l.t.includes("audit@exemplo.pt"))).toBe(false);
  });

  it("getDoctor devolve null se não existir", async () => {
    expect(await getDoctor(h.db, "00000000-0000-4000-8000-000000000000")).toBeNull();
  });
});

describe("língua e seed", () => {
  it("normalizarLingua", () => {
    expect(normalizarLingua("pt-PT")).toBe("pt");
    expect(normalizarLingua(" EN ")).toBe("en");
    expect(normalizarLingua("Inglês")).toBeNull();
    expect(normalizarLingua("pt_BR")).toBe("pt");
  });

  it("ingestDoctors normaliza a língua, recusa outra e recusa pares repetidos", async () => {
    const { ingestDoctors } = await import("../../src/domain/ingest-brain.js");
    const [id] = await ingestDoctors(h.db, ctx, [
      { name: "Dr. Seed Um", specialty: "geral", language: "pt-PT" },
    ]);
    expect((await getDoctor(h.db, id as string))?.language).toBe("pt");
    expect(
      (await erroDe(ingestDoctors(h.db, ctx, [{ name: "X", specialty: null, language: "Inglês" }])))
        .code,
    ).toBe("VALIDATION");
    const dup = await erroDe(
      ingestDoctors(h.db, ctx, [{ name: "dr. seed um", specialty: "GERAL", language: "pt" }]),
    );
    expect(dup.code).toBe("DUPLICATE");
  });
});
