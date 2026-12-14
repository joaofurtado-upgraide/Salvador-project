import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DomainError } from "../../src/domain/errors.js";
import { getSupplementChanges, getSupplements } from "../../src/domain/supplements-read.js";
import {
  addSupplement,
  setBlockTime,
  stopSupplement,
  updateSupplement,
} from "../../src/domain/supplements.js";
import { createMigratedDatabase, type TestDatabase } from "../helpers/db.js";
import { AGORA, ctx, openAppDb } from "../helpers/domain.js";

const HOJE = "2026-12-14";
const AMANHA = "2026-12-15";
const ONTEM = "2026-12-13";

let tdb: TestDatabase;
let h: ReturnType<typeof openAppDb>;
let n = 0;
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

/** Suplemento fictício novo (nome único por chamada). */
async function novo(extra: Record<string, unknown> = {}) {
  n += 1;
  return addSupplement(h.db, ctx, {
    name: `Magnésio teste ${n}`,
    dose: "200 mg",
    form: "cápsula",
    block: "noite",
    started_on: ONTEM,
    ...extra,
  });
}

const contarMudancas = async (id: string) =>
  Number(
    (
      await h.db.query<{ n: string }>(
        "select count(*)::text as n from factos.supplement_change where supplement_id = $1",
        [id],
      )
    ).rows[0]?.n,
  );
const versoes = async (id: string) =>
  (
    await h.db.query<{ valid_from: string; valid_to: string | null; block: string; dose: string }>(
      `select valid_from::text, valid_to::text, block, dose from factos.supplement_version
        where supplement_id = $1 order by valid_from`,
      [id],
    )
  ).rows;

describe("addSupplement", () => {
  it("cria suplemento, primeira versão e mudança start na mesma transação", async () => {
    const s = await addSupplement(h.db, ctx, {
      name: "Vitamina D fictícia",
      dose: "2000 UI",
      form: "gotas",
      block: "manha",
      with_food: true,
      reason: "teste",
    });
    expect(s).toMatchObject({
      name: "Vitamina D fictícia",
      dose: "2000 UI",
      block: "manha",
      with_food: true,
      reminder_delay_min: 60,
      started_on: HOJE,
    });
    expect(s.summary_pt).toBe("Vitamina D fictícia: início, a partir de 14/12/2026");
    expect(await versoes(s.id)).toEqual([
      { valid_from: HOJE, valid_to: null, block: "manha", dose: "2000 UI" },
    ]);
    const c = await h.db.query(
      "select change_type, effective_date::text as d, origin from factos.supplement_change where supplement_id = $1",
      [s.id],
    );
    expect(c.rows).toEqual([{ change_type: "start", d: HOJE, origin: "voz" }]);
    const audit = await h.db.query(
      "select fields, result from sistema.audit_log where action = 'add_supplement' and entity_id = $1",
      [s.id],
    );
    expect(audit.rows[0]).toMatchObject({ result: "ok" });
    expect(JSON.stringify(audit.rows[0])).not.toContain("2000");
  });

  it("nome ativo repetido (sem maiúsculas nem acentos) -> DUPLICATE", async () => {
    await addSupplement(h.db, ctx, { name: "Ómega 3 fictício", dose: "1 g", block: "jantar" });
    await rejeita(
      addSupplement(h.db, ctx, { name: "  OMEGA 3 FICTICIO ", dose: "1 g", block: "jantar" }),
      "DUPLICATE",
    );
  });

  it("nome de suplemento parado pode voltar a ser usado", async () => {
    const a = await addSupplement(h.db, ctx, {
      name: "Zinco fictício",
      dose: "5 mg",
      block: "manha",
    });
    await stopSupplement(h.db, ctx, { id: a.id });
    await addSupplement(h.db, ctx, { name: "zinco ficticio", dose: "5 mg", block: "manha" });
  });

  it("valida entrada: bloco desconhecido e atraso fora de 15–720", async () => {
    await rejeita(
      addSupplement(h.db, ctx, { name: "X1", dose: "1", block: "madrugada" }),
      "VALIDATION",
    );
    await rejeita(
      addSupplement(h.db, ctx, { name: "X2", dose: "1", block: "noite", reminder_delay_min: 14 }),
      "VALIDATION",
    );
    await rejeita(
      addSupplement(h.db, ctx, { name: "X3", dose: "1", block: "noite", reminder_delay_min: 721 }),
      "VALIDATION",
    );
  });
});

type Caso = {
  nome: string;
  /** Alterações a pedir. */
  pedido: Record<string, unknown>;
  /** Dia em que a versão aberta começou. */
  versaoDesde?: string;
  esperado: "inalterado" | "nova-versao" | "mesma-versao" | "INVALID_STATE";
};

describe("updateSupplement: regras (tabela)", () => {
  const casos: Caso[] = [
    { nome: "sem campos", pedido: {}, esperado: "inalterado" },
    {
      nome: "mesmos valores da versão em vigor",
      pedido: { dose: "200 mg", block: "noite", form: "cápsula" },
      esperado: "inalterado",
    },
    {
      nome: "effective_from antes do valid_from da versão aberta",
      pedido: { block: "almoco", effective_from: ONTEM },
      versaoDesde: HOJE,
      esperado: "INVALID_STATE",
    },
    {
      nome: "effective_from igual ao valid_from atualiza a versão",
      pedido: { block: "almoco", effective_from: HOJE },
      versaoDesde: HOJE,
      esperado: "mesma-versao",
    },
    {
      nome: "amanhã cria nova versão",
      pedido: { block: "almoco", effective_from: AMANHA },
      esperado: "nova-versao",
    },
    {
      nome: "omissão de effective_from é hoje",
      pedido: { dose: "300 mg" },
      esperado: "nova-versao",
    },
    {
      nome: "sem alteração efetiva e data antiga: nada a gravar",
      pedido: { dose: "200 mg", effective_from: ONTEM },
      versaoDesde: HOJE,
      esperado: "inalterado",
    },
  ];
  for (const c of casos) {
    it(c.nome, async () => {
      const s = await novo({ started_on: c.versaoDesde ?? ONTEM });
      const antes = await contarMudancas(s.id);
      const p = updateSupplement(h.db, ctx, { id: s.id, ...c.pedido });
      if (c.esperado === "INVALID_STATE") {
        await rejeita(p, "INVALID_STATE");
        expect(await contarMudancas(s.id)).toBe(antes);
        return;
      }
      const r = await p;
      const v = await versoes(s.id);
      if (c.esperado === "inalterado") {
        expect(r.changed).toBe(false);
        expect(v).toHaveLength(1);
        expect(await contarMudancas(s.id)).toBe(antes);
        return;
      }
      expect(r.changed).toBe(true);
      expect(await contarMudancas(s.id)).toBeGreaterThan(antes);
      if (c.esperado === "mesma-versao") {
        expect(v).toHaveLength(1);
        expect(v[0]).toMatchObject({ valid_from: HOJE, valid_to: null, block: "almoco" });
      } else {
        expect(v).toHaveLength(2);
        const ef = (c.pedido["effective_from"] as string | undefined) ?? HOJE;
        expect(v[0]).toMatchObject({ valid_to: ef });
        expect(v[1]).toMatchObject({ valid_from: ef, valid_to: null });
      }
    });
  }

  it("suplemento parado -> INVALID_STATE; id inexistente -> NOT_FOUND", async () => {
    const s = await novo();
    await stopSupplement(h.db, ctx, { id: s.id });
    await rejeita(updateSupplement(h.db, ctx, { id: s.id, dose: "1 g" }), "INVALID_STATE");
    await rejeita(
      updateSupplement(h.db, ctx, { id: "00000000-0000-4000-8000-000000000000", dose: "1 g" }),
      "NOT_FOUND",
    );
  });

  it("uma mudança por campo, com tipos certos, before/after, effective_date e recorded_at", async () => {
    const s = await novo({ with_food: false });
    const r = await updateSupplement(h.db, ctx, {
      id: s.id,
      dose: "300 mg",
      form: "comprimido",
      block: "almoco",
      with_food: true,
      reminder_delay_min: 90,
      effective_from: AMANHA,
    });
    const c = await h.db.query<{
      change_type: string;
      field: string;
      before: Record<string, unknown>;
      after: Record<string, unknown>;
      effective_date: string;
      origin: string;
      recorded_at: Date;
    }>(
      `select change_type, field, before, after, effective_date::text, origin, recorded_at
         from factos.supplement_change where supplement_id = $1 and change_type <> 'start'
        order by field`,
      [s.id],
    );
    expect(c.rows.map((x) => [x.change_type, x.field])).toEqual([
      ["time", "block"],
      ["dose", "dose"],
      ["form", "form"],
      ["reminder", "reminder_delay_min"],
      ["food", "with_food"],
    ]);
    const bloco = c.rows.find((x) => x.field === "block");
    expect(bloco).toMatchObject({
      before: { block: "noite" },
      after: { block: "almoco" },
      effective_date: AMANHA,
      origin: "voz",
    });
    expect(c.rows.find((x) => x.field === "with_food")).toMatchObject({
      before: { with_food: false },
      after: { with_food: true },
    });
    expect(c.rows.find((x) => x.field === "reminder_delay_min")).toMatchObject({
      before: { reminder_delay_min: 60 },
      after: { reminder_delay_min: 90 },
    });
    expect(Math.abs(bloco!.recorded_at.getTime() - Date.now())).toBeLessThan(60_000);
    expect(r.version).toMatchObject({
      dose: "300 mg",
      block: "almoco",
      with_food: true,
      reminder_delay_min: 90,
      valid_from: AMANHA,
    });
  });
});

describe("magnésio noite -> almoço a partir de amanhã (voz)", () => {
  it("grava antes/depois, mostra amanhã no almoço e hoje ainda na noite; histórico só cresce", async () => {
    const s = await novo({ name: "Magnésio (bisglicinato)" });
    const antes = await contarMudancas(s.id);
    const r = await updateSupplement(h.db, ctx, {
      id: s.id,
      block: "almoco",
      effective_from: AMANHA,
    });
    expect(r.changed).toBe(true);
    expect(r.summary_pt).toBe("Magnésio: noite → almoço, a partir de 15/12/2026");

    const hoje = await getSupplements(h.db, { include_stopped: false, date: HOJE }, AGORA);
    const amanha = await getSupplements(h.db, { include_stopped: false, date: AMANHA }, AGORA);
    const em = (res: typeof hoje, bloco: string) =>
      res.blocks.find((b) => b.key === bloco)?.supplements.some((x) => x.id === s.id);
    expect(em(hoje, "noite")).toBe(true);
    expect(em(hoje, "almoco")).toBe(false);
    expect(em(amanha, "almoco")).toBe(true);
    expect(em(amanha, "noite")).toBe(false);

    const hist = await getSupplementChanges(h.db, { supplement_id: s.id });
    const time = hist.changes.find((c) => c.change_type === "time");
    expect(time).toMatchObject({
      before: { block: "noite" },
      after: { block: "almoco" },
      effective_date: AMANHA,
      origin: "voz",
    });
    expect(time?.recorded_at).toBeTruthy();
    expect(await contarMudancas(s.id)).toBe(antes + 1);

    // A versão antiga ficou intacta (só foi fechada).
    expect(await versoes(s.id)).toEqual([
      { valid_from: ONTEM, valid_to: AMANHA, block: "noite", dose: "200 mg" },
      { valid_from: AMANHA, valid_to: null, block: "almoco", dose: "200 mg" },
    ]);
  });

  it("não apaga nem altera linhas de supplement_change anteriores", async () => {
    const s = await novo();
    const lerTudo = () =>
      h.db.query(
        "select * from factos.supplement_change where supplement_id = $1 order by recorded_at, id",
        [s.id],
      );
    const antes = (await lerTudo()).rows;
    await updateSupplement(h.db, ctx, { id: s.id, dose: "250 mg", effective_from: AMANHA });
    await updateSupplement(h.db, ctx, { id: s.id, dose: "300 mg", effective_from: AMANHA });
    const depois = (await lerTudo()).rows;
    expect(depois.length).toBe(antes.length + 2);
    for (const a of antes) expect(depois).toContainEqual(a);
  });
});

describe("stopSupplement", () => {
  it("parar hoje: ausente de get_supplements de hoje (e não devido), versão fechada hoje", async () => {
    const s = await novo({ started_on: HOJE });
    const r = await stopSupplement(h.db, ctx, { id: s.id, reason: "teste" });
    expect(r).toMatchObject({ id: s.id, stopped_on: HOJE, already_stopped: false });
    expect(r.summary_pt).toContain("parado");
    const hoje = await getSupplements(h.db, { include_stopped: true, date: HOJE }, AGORA);
    expect(hoje.blocks.flatMap((b) => b.supplements).some((x) => x.id === s.id)).toBe(false);
    expect(hoje.stopped?.some((x) => x.id === s.id)).toBe(true);
    expect(await versoes(s.id)).toEqual([
      { valid_from: HOJE, valid_to: HOJE, block: "noite", dose: "200 mg" },
    ]);
    const c = await h.db.query(
      "select change_type, effective_date::text as d, origin, after from factos.supplement_change where supplement_id = $1 and change_type = 'stop'",
      [s.id],
    );
    expect(c.rows).toHaveLength(1);
    expect(c.rows[0]).toMatchObject({ d: HOJE, origin: "voz" });
  });

  it("repetir devolve o estado sem gravar", async () => {
    const s = await novo();
    await stopSupplement(h.db, ctx, { id: s.id });
    const antes = await contarMudancas(s.id);
    const r = await stopSupplement(h.db, ctx, { id: s.id, stopped_on: AMANHA });
    expect(r).toMatchObject({ already_stopped: true, stopped_on: HOJE });
    expect(await contarMudancas(s.id)).toBe(antes);
  });

  it("parar numa data anterior ao início da versão -> INVALID_STATE; inexistente -> NOT_FOUND", async () => {
    const s = await novo({ started_on: HOJE });
    await rejeita(stopSupplement(h.db, ctx, { id: s.id, stopped_on: ONTEM }), "INVALID_STATE");
    await rejeita(
      stopSupplement(h.db, ctx, { id: "00000000-0000-4000-8000-000000000000" }),
      "NOT_FOUND",
    );
  });

  it("parar no futuro mantém-no ativo até lá", async () => {
    const s = await novo();
    await stopSupplement(h.db, ctx, { id: s.id, stopped_on: AMANHA });
    const hoje = await getSupplements(h.db, { include_stopped: false, date: HOJE }, AGORA);
    expect(hoje.blocks.flatMap((b) => b.supplements).some((x) => x.id === s.id)).toBe(true);
  });
});

describe("setBlockTime", () => {
  it("atualiza a hora do bloco e audita", async () => {
    const r = await setBlockTime(h.db, ctx, { block: "jantar", time: "20:30" });
    expect(r).toMatchObject({ block: "jantar", time: "20:30" });
    const hoje = await getSupplements(h.db, { include_stopped: false, date: HOJE }, AGORA);
    expect(hoje.blocks.find((b) => b.key === "jantar")?.time).toBe("20:30");
  });

  it("recusa hora inválida e bloco inexistente", async () => {
    await rejeita(setBlockTime(h.db, ctx, { block: "jantar", time: "25:00" }), "VALIDATION");
    await rejeita(setBlockTime(h.db, ctx, { block: "jantar", time: "9:00" }), "VALIDATION");
    await rejeita(setBlockTime(h.db, ctx, { block: "madrugada", time: "03:00" }), "VALIDATION");
  });
});
