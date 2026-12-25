// Respostas JSON-RPC são inspecionadas de forma dinâmica: `any` é aceitável só neste ficheiro de teste.
/* eslint-disable @typescript-eslint/no-explicit-any */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { confirmDocument, registerExtraction } from "../../src/domain/documents.js";
import { jobsStale, shortcutsStale } from "../../src/domain/status.js";
import { addDays } from "../../src/domain/time.js";
import { generate } from "../../src/seed/generate.js";
import { loadSeed } from "../../src/seed/load.js";
import { createMigratedDatabase, withClient, type TestDatabase } from "../helpers/db.js";
import { ctx, insertDocument, openAppDb } from "../helpers/domain.js";
import { ANCORA, criarCliente, type Cliente } from "../helpers/read-tools.js";

const data = generate({ seed: "teste-leitura", anchorDate: ANCORA });
let tdb: TestDatabase;
let h: ReturnType<typeof openAppDb>;
let cliente: Cliente;
let tdb2: TestDatabase;
let h2: ReturnType<typeof openAppDb>;
let tdb3: TestDatabase;

beforeAll(async () => {
  tdb = await createMigratedDatabase();
  h = openAppDb(tdb.appUrl);
  await loadSeed(h.db, data);
  cliente = criarCliente(h.db);
  tdb2 = await createMigratedDatabase();
  h2 = openAppDb(tdb2.appUrl);
  tdb3 = await createMigratedDatabase();
}, 120_000);
afterAll(async () => {
  await h.pool.end();
  await h2.pool.end();
  await tdb.drop();
  await tdb2.drop();
  await tdb3.drop();
});

const sc = (r: { body: { result: { structuredContent: any } } }) => r.body.result.structuredContent;
// Convenção de C1: o texto JSON de uma resposta (uma cópia) fica abaixo de 100 000 caracteres.
const tamanho = (r: { body: { result: { content: Array<{ text: string }> } } }) =>
  r.body.result.content[0]!.text.length;

describe("get_labs", () => {
  it("latest: 2 fora da referência na análise recente, com hs_crp e origem", async () => {
    const r = await cliente.chamar("get_labs", {});
    expect(r.body.result.isError).toBeFalsy();
    const s = sc(r);
    expect(s.view).toBe("latest");
    expect(s.out_of_range_count).toBe(2);
    const fora = s.labs.filter((l: any) => l.out_of_range).map((l: any) => l.marker);
    expect(fora.sort()).toEqual(["acido_urico", "colesterol_ldl"]);
    const ldl = s.labs.find((l: any) => l.marker === "colesterol_ldl");
    expect(ldl).toMatchObject({
      value: 131,
      unit: "mg/dL",
      ref_high: 116,
      out_of_range: "high",
      collected_on: addDays(ANCORA, -14),
      lab: "Laboratório Exemplo",
      origin: "documento",
    });
    expect(ldl.document_id).toBeTruthy();
    const crp = s.labs.find((l: any) => l.marker === "hs_crp");
    expect(crp).toMatchObject({ unit: "mg/L", ref_high: 3, out_of_range: null });
    expect(s.count).toBe(s.labs.length);
    expect(new Set(s.labs.map((l: any) => l.marker)).size).toBe(s.labs.length);
  });

  it("history: todos os valores do marcador por data, com a análise antiga fora da referência", async () => {
    const r = await cliente.chamar("get_labs", { marker: "colesterol_ldl", view: "history" });
    const s = sc(r);
    expect(s.labs.map((l: any) => [l.collected_on, l.value, l.out_of_range])).toEqual([
      [addDays(ANCORA, -80), 142, "high"],
      [addDays(ANCORA, -14), 131, "high"],
    ]);
    // variação face à colheita anterior (mesma unidade), calculada no servidor
    expect(s.labs.map((l: any) => l.variation_pct)).toEqual([null, -7.7]);
    const ultimo = sc(await cliente.chamar("get_labs", { marker: "colesterol_ldl" }));
    expect(ultimo.labs[0].variation_pct).toBe(-7.7);
    const filtrado = await cliente.chamar("get_labs", {
      marker: "colesterol_ldl",
      view: "history",
      from: addDays(ANCORA, -30),
    });
    expect(sc(filtrado).count).toBe(1);
  });

  it("documento pendente nunca aparece", async () => {
    const doc = await insertDocument(h.db, "pendente.pdf");
    await registerExtraction(h.db, ctx, {
      document_id: doc,
      model: "teste",
      prompt_version: "t1",
      raw: {
        doc_date: ANCORA,
        lab: "Fictício",
        doc_type: "analises",
        markers: [{ marker: "marcador_pendente", value: 9, unit: "x" }],
      },
    });
    const r = await cliente.chamar("get_labs", { view: "history" });
    expect(sc(r).labs.map((l: any) => l.marker)).not.toContain("marcador_pendente");
    expect(JSON.stringify(r.body)).not.toContain(doc);
  });

  it("latest: com a mesma data de colheita desempata por confirmed_at (depois id)", async () => {
    const hl = openAppDb(tdb3.appUrl);
    try {
      const c2 = criarCliente(hl.db);
      const ids: string[] = [];
      for (const valor of [11, 22]) {
        const doc = await insertDocument(hl.db, `empate-${valor}.pdf`);
        await registerExtraction(hl.db, ctx, {
          document_id: doc,
          model: "teste",
          prompt_version: "t1",
          raw: {
            doc_date: "2026-12-01",
            lab: "Fictício",
            doc_type: "analises",
            markers: [{ marker: "marcador_empate", value: valor, unit: "x" }],
          },
        });
        await confirmDocument(hl.db, ctx, doc);
        ids.push(doc);
      }
      // O primeiro a ser inserido passa a ser o confirmado mais tarde: tem de ganhar.
      await withClient(tdb3.ownerUrl, (c) =>
        c.query(
          `update factos.lab_marker set confirmed_at = now() + interval '1 hour'
          where document_id = $1`,
          [ids[0]],
        ),
      );
      const s = sc(await c2.chamar("get_labs", { marker: "marcador_empate" }));
      expect(s.labs).toHaveLength(1);
      expect(s.labs[0].value).toBe(11);
      expect(s.labs[0].document_id).toBe(ids[0]);
    } finally {
      await hl.pool.end();
    }
  });

  it("entrada inválida e tamanho", async () => {
    const r = await cliente.chamar("get_labs", { view: "tudo" });
    expect(r.body.result.isError).toBe(true);
    expect(r.body.result.content[0].text).toMatch(/^Dados inválidos/);
    const max = await cliente.chamar("get_labs", { view: "history" });
    expect(tamanho(max)).toBeLessThan(100_000);
  });
});

describe("get_supplements e get_supplement_changes", () => {
  const mag = data.supplements.find((s) => s.key === "magnesio")!;
  const nomesNoBloco = (s: any, bloco: string) =>
    s.blocks.find((b: any) => b.key === bloco).supplements.map((x: any) => x.name);

  it("magnésio muda de noite para almoço na data da mudança", async () => {
    const antes = sc(await cliente.chamar("get_supplements", { date: addDays(ANCORA, -4) }));
    const depois = sc(await cliente.chamar("get_supplements", { date: addDays(ANCORA, -3) }));
    expect(nomesNoBloco(antes, "noite")).toContain(mag.name);
    expect(nomesNoBloco(antes, "almoco")).not.toContain(mag.name);
    expect(nomesNoBloco(depois, "almoco")).toContain(mag.name);
    expect(nomesNoBloco(depois, "noite")).not.toContain(mag.name);
    expect(antes.blocks.map((b: any) => b.key)).toEqual(["manha", "almoco", "jantar", "noite"]);
    expect(antes.blocks[3]).toMatchObject({ label: "Noite", time: "22:30" });
  });

  it("omissão é hoje; 8 suplementos com versão válida, com dose e origem da versão", async () => {
    const s = sc(await cliente.chamar("get_supplements", {}));
    expect(s.date).toBe(ANCORA);
    const todos = s.blocks.flatMap((b: any) => b.supplements);
    expect(todos).toHaveLength(8);
    expect(s.stopped).toBeUndefined();
    const d3 = todos.find((x: any) => x.name === "Vitamina D3");
    expect(d3).toMatchObject({
      dose: "2000 UI",
      reminder_delay_min: 60,
      version_valid_from: addDays(ANCORA, -45),
    });
    const com = sc(await cliente.chamar("get_supplements", { include_stopped: true }));
    expect(com.stopped).toEqual([]);
  });

  it("suplementos parados só aparecem com include_stopped", async () => {
    await h.db.query(`update factos.supplement set stopped_on = $1 where name = 'Coenzima Q10'`, [
      addDays(ANCORA, -1),
    ]);
    const sem = sc(await cliente.chamar("get_supplements", {}));
    expect(sem.blocks.flatMap((b: any) => b.supplements)).toHaveLength(7);
    const com = sc(await cliente.chamar("get_supplements", { include_stopped: true }));
    expect(com.stopped).toMatchObject([{ name: "Coenzima Q10", stopped_on: addDays(ANCORA, -1) }]);
    await h.db.query(`update factos.supplement set stopped_on = null where name = 'Coenzima Q10'`);
  });

  it("changes: summary_pt igual ao de get_metrics.events", async () => {
    const r = await cliente.chamar("get_supplement_changes", {
      from: addDays(ANCORA, -3),
      to: ANCORA,
    });
    const s = sc(r);
    expect(s.count).toBe(1);
    expect(s.changes[0]).toMatchObject({
      supplement: mag.name,
      change_type: "time",
      field: "block",
      before: { block: "noite" },
      after: { block: "almoco" },
      effective_date: addDays(ANCORA, -3),
      summary_pt: "Magnésio: noite → almoço",
    });
    expect(s.changes[0].origin).toBeTruthy();
    expect(new Date(s.changes[0].recorded_at).toString()).not.toBe("Invalid Date");
    const m = await cliente.chamar("get_metrics", {
      metrics: ["hrv"],
      from: addDays(ANCORA, -3),
      to: ANCORA,
    });
    const ev = sc(m).events.find((e: any) => e.change_type === "time");
    expect(ev.summary_pt).toBe(s.changes[0].summary_pt);
  });

  it("changes: filtro por suplemento e tamanho com tudo", async () => {
    const id = sc(await cliente.chamar("get_supplement_changes", {})).changes.find(
      (c: any) => c.change_type === "time",
    ).supplement_id;
    const f = sc(await cliente.chamar("get_supplement_changes", { supplement_id: id }));
    expect(f.count).toBe(2);
    expect(f.truncated).toBe(false);
    const r = await cliente.chamar("get_supplement_changes", { supplement_id: "x" });
    expect(r.body.result.isError).toBe(true);
    const tudo = await cliente.chamar("get_supplement_changes", {});
    expect(tamanho(tudo)).toBeLessThan(100_000);
    expect(
      tamanho(await cliente.chamar("get_supplements", { include_stopped: true })),
    ).toBeLessThan(100_000);
  });
});

describe("get_supplement_changes: truncagem", () => {
  it("quando corta, mantém as mudanças mais recentes e devolve-as por ordem cronológica", async () => {
    const db = openAppDb(tdb3.appUrl);
    try {
      await withClient(tdb3.ownerUrl, async (c) => {
        const s = await c.query<{ id: string }>(
          `insert into factos.supplement (name, started_on, origin)
           values ('Suplemento fictício', '2020-01-01', 'seed') returning id`,
        );
        await c.query(
          `insert into factos.supplement_change
             (supplement_id, change_type, field, before, after, effective_date, origin)
           select $1, 'dose', 'dose', '{"dose":"a"}', '{"dose":"b"}',
                  date '2020-01-01' + g, 'seed'
             from generate_series(0, 509) g`,
          [s.rows[0]!.id],
        );
      });
      const r = sc(await criarCliente(db.db).chamar("get_supplement_changes", {}));
      expect(r.truncated).toBe(true);
      expect(r.count).toBe(250);
      const datas = r.changes.map((c: any) => c.effective_date);
      expect(datas).toEqual([...datas].sort());
      expect(datas[0]).toBe(addDays("2020-01-01", 260));
      expect(datas[249]).toBe(addDays("2020-01-01", 509));
    } finally {
      await db.pool.end();
    }
  });
});

describe("get_intakes", () => {
  const de = "2026-12-01";
  const ate = "2026-12-13";
  const doSeed = data.intakes.filter((i) => i.day >= de && i.day <= ate);

  it("aderência coerente com o seed (SQL), no total e por suplemento", async () => {
    const s = sc(await cliente.chamar("get_intakes", { from: de, to: ate }));
    const taken = doSeed.filter((i) => i.status === "taken").length;
    expect(s.adherence.expected).toBe(doSeed.length);
    expect(s.adherence.taken).toBe(taken);
    expect(s.adherence.total_pct).toBeCloseTo((100 * taken) / doSeed.length, 1);
    expect(s.days).toHaveLength(13);
    const k = data.supplements.find((x) => x.key === "k2")!;
    const dele = doSeed.filter((i) => i.supplement_key === "k2");
    const p = s.adherence.by_supplement.find((x: any) => x.name === k.name);
    expect(p.expected).toBe(dele.length);
    expect(p.taken).toBe(dele.filter((i) => i.status === "taken").length);
    expect(s.adherence.by_supplement).toHaveLength(8);
    const estados = new Set(
      s.days.flatMap((d: any) =>
        d.blocks.flatMap((b: any) => b.supplements.map((x: any) => x.status)),
      ),
    );
    expect(
      [...estados].every((e) => ["taken", "not_taken", "no_answer"].includes(e as string)),
    ).toBe(true);
  });

  it("hoje às 10:00 não há pendentes; às 21:00 o jantar sem resposta fica pending", async () => {
    const manha = sc(await cliente.chamar("get_intakes", { from: ANCORA, to: ANCORA }));
    const todosManha = manha.days[0].blocks.flatMap((b: any) => b.supplements);
    expect(todosManha.some((x: any) => x.status === "pending")).toBe(false);
    expect(manha.days[0].blocks.map((b: any) => b.key)).not.toContain("jantar");

    const tarde = criarCliente(h.db, new Date(`${ANCORA}T21:00:00.000Z`));
    const s = sc(await tarde.chamar("get_intakes", { from: ANCORA, to: ANCORA }));
    const jantar = s.days[0].blocks.find((b: any) => b.key === "jantar");
    const esperados = data.supplements
      .filter((x) =>
        x.versions.some(
          (v) =>
            v.block === "jantar" && v.valid_from <= ANCORA && (!v.valid_to || ANCORA < v.valid_to),
        ),
      )
      .map((x) => x.name)
      .sort();
    expect(jantar.supplements.map((x: any) => x.name).sort()).toEqual(esperados);
    expect(jantar.supplements.every((x: any) => x.status === "pending")).toBe(true);
    // O bloco da noite (22:30) ainda não passou.
    expect(s.days[0].blocks.map((b: any) => b.key)).not.toContain("noite");
    expect(s.adherence.expected).toBeGreaterThan(manha.adherence.expected);
  });

  it("dia passado sem linhas de toma fica pending; futuro fica de fora", async () => {
    const f = await criarCliente(h.db, new Date("2026-12-20T10:00:00Z")).chamar("get_intakes", {
      from: "2026-12-15",
      to: "2026-12-21",
    });
    const s = sc(f);
    expect(s.days.map((d: any) => d.day)).toEqual([
      "2026-12-15",
      "2026-12-16",
      "2026-12-17",
      "2026-12-18",
      "2026-12-19",
      "2026-12-20",
    ]);
    expect(s.days[0].blocks.flatMap((b: any) => b.supplements).length).toBe(8);
    expect(s.adherence.total_pct).toBe(0);
  });

  it("valida o intervalo e o tamanho máximo (92 dias) fica abaixo de 100 000", async () => {
    const mau = await cliente.chamar("get_intakes", { from: "2026-01-01", to: "2026-12-31" });
    expect(mau.body.result.isError).toBe(true);
    expect(mau.body.result.content[0].text).toMatch(/92 dias/);
    expect((await cliente.chamar("get_intakes", { from: ANCORA })).body.result.isError).toBe(true);
    const max = await cliente.chamar("get_intakes", {
      from: addDays(ANCORA, -91),
      to: ANCORA,
    });
    expect(max.body.result.isError).toBeFalsy();
    expect(sc(max).days).toHaveLength(92);
    expect(tamanho(max)).toBeLessThan(100_000);
  });
});

describe("get_profile", () => {
  it("perfil com idade calculada, medicação e médicos fictícios", async () => {
    const r = await cliente.chamar("get_profile", {});
    const s = sc(r);
    expect(s.profile).toMatchObject({
      age: 60,
      sex: "masculino",
      height_cm: 178,
      weight_kg: 82,
    });
    expect(s.profile.history).toContain("Hipertensão");
    expect(s.medication).toMatchObject([{ name: "Ramipril", dose: "5 mg", stopped_on: null }]);
    expect(s.stopped).toBeUndefined();
    expect(s.doctors.map((d: any) => d.name).sort()).toEqual([
      "Dr. Exemplo Cardio",
      "Dra. Exemplo Geral",
    ]);
    expect(s.doctors.every((d: any) => /Exemplo/.test(d.name))).toBe(true);
    expect(tamanho(r)).toBeLessThan(100_000);
  });

  it("idade antes e depois do aniversário (17 de abril)", async () => {
    const antes = criarCliente(h.db, new Date("2026-04-16T12:00:00Z"));
    const depois = criarCliente(h.db, new Date("2026-04-17T12:00:00Z"));
    expect(sc(await antes.chamar("get_profile", {})).profile.age).toBe(59);
    expect(sc(await depois.chamar("get_profile", {})).profile.age).toBe(60);
  });

  it("medicação parada só com include_stopped", async () => {
    await h.db.query(`update factos.medication set stopped_on = $1`, [addDays(ANCORA, -2)]);
    expect(sc(await cliente.chamar("get_profile", {})).medication).toEqual([]);
    const s = sc(await cliente.chamar("get_profile", { include_stopped: true }));
    expect(s.stopped).toHaveLength(1);
    expect(s.medication).toEqual([]);
    await h.db.query(`update factos.medication set stopped_on = null`);
  });
});

describe("shortcutsStale", () => {
  const T = (iso: string) => new Date(iso);
  const casos: Array<[string, string, string | null, boolean]> = [
    ["nunca visto, 12:00", "2026-12-14T12:00:00Z", null, true],
    ["nunca visto, 06:59", "2026-12-14T06:59:00Z", null, false],
    ["nunca visto, 07:00", "2026-12-14T07:00:00Z", null, true],
    ["nunca visto, 22:59", "2026-12-14T22:59:00Z", null, true],
    ["nunca visto, 23:00", "2026-12-14T23:00:00Z", null, false],
    ["visto há 2 h, 12:00", "2026-12-14T12:00:00Z", "2026-12-14T10:00:00Z", false],
    ["visto há exatamente 3 h", "2026-12-14T12:00:00Z", "2026-12-14T09:00:00Z", false],
    ["visto há 3 h e 1 min", "2026-12-14T12:00:00Z", "2026-12-14T08:59:00Z", true],
    ["visto há 10 h, de noite", "2026-12-14T23:30:00Z", "2026-12-14T13:00:00Z", false],
    ["verão: 06:30 UTC = 07:30 Lisboa", "2026-07-01T06:30:00Z", null, true],
    ["verão: 05:30 UTC = 06:30 Lisboa", "2026-07-01T05:30:00Z", null, false],
    ["verão: 22:30 UTC = 23:30 Lisboa", "2026-07-01T22:30:00Z", null, false],
  ];
  for (const [nome, agora, visto, esperado] of casos) {
    it(nome, () => {
      expect(shortcutsStale(T(agora), visto ? T(visto) : null)).toBe(esperado);
    });
  }
});

describe("jobsStale", () => {
  const T = (iso: string) => new Date(iso);
  it("nunca visto = stale, a qualquer hora", () => {
    expect(jobsStale(T("2026-12-14T12:00:00Z"), null)).toBe(true);
    expect(jobsStale(T("2026-12-14T03:00:00Z"), null)).toBe(true);
  });
  it("35 minutos exatos ainda não é stale; mais um segundo é", () => {
    expect(jobsStale(T("2026-12-14T12:00:00Z"), T("2026-12-14T11:25:00Z"))).toBe(false);
    expect(jobsStale(T("2026-12-14T12:00:00Z"), T("2026-12-14T11:24:59Z"))).toBe(true);
  });
  it("vale de noite e em horário de verão (sem janela horária)", () => {
    expect(jobsStale(T("2026-07-01T02:30:00Z"), T("2026-07-01T01:00:00Z"))).toBe(true);
    expect(jobsStale(T("2026-07-01T02:30:00Z"), T("2026-07-01T02:00:00Z"))).toBe(false);
  });
});

describe("get_status", () => {
  it("base vazia: tudo por ligar, sem tarefas, stale em função da hora", async () => {
    const dia = criarCliente(h2.db, new Date("2026-12-14T12:00:00Z"));
    const noite = criarCliente(h2.db, new Date("2026-12-14T03:00:00Z"));
    const s = sc(await dia.chamar("get_status", {}));
    expect(s.whoop).toEqual({
      connection: "not_connected",
      last_sync_at: null,
      last_day_with_data: null,
    });
    expect(s.oura.connection).toBe("not_connected");
    expect(s.shortcuts).toEqual({ last_seen_at: null, stale: true });
    expect(s.documents).toEqual({ unread: 0, pending: 0, read_error: 0 });
    expect(s.jobs).toEqual([]);
    expect(sc(await noite.chamar("get_status", {})).shortcuts.stale).toBe(false);
  });

  it("com ligações, sincronizações, heartbeat, documentos e tarefas", async () => {
    await h2.db.query(
      `insert into sistema.connection (brand, status) values ('whoop', 'connected'), ('oura', 'needs_relogin')`,
    );
    await h2.db.query(
      `insert into arquivo.raw_sync (source, endpoint, payload, fetched_at) values
         ('whoop', 'x', '{}', '2026-12-14T06:00:00Z'), ('whoop', 'x', '{}', '2026-12-14T08:00:00Z'),
         ('oura', 'x', '{}', '2026-12-13T08:00:00Z')`,
    );
    await h2.db.query(
      `insert into factos.daily_metric (day, metric, value, unit, source_used, source_values, origin)
       values ('2026-12-12', 'hrv', 50, 'ms', 'whoop', '{"whoop": 50, "oura": null}', 'whoop'),
              ('2026-12-13', 'hrv', 52, 'ms', 'oura', '{"whoop": null, "oura": 52}', 'oura')`,
    );
    await h2.db.query(
      `insert into sistema.client_heartbeat (client, last_seen_at) values
         ('shortcuts', '2026-12-14T11:00:00Z'), ('outro', '2026-12-14T11:30:00Z')`,
    );
    for (const st of ["unread", "pending", "pending", "read_error", "rejected"]) {
      const d = await insertDocument(h2.db, `d-${Math.random()}.pdf`);
      await h2.db.query(
        `insert into factos.document_status (document_id, status) values ($1, $2)`,
        [d, st],
      );
    }
    await h2.db.query(
      `insert into sistema.job_run (job, day, status, started_at) values
         ('sync', '2026-12-14', 'ok', '2026-12-14T08:00:00Z'),
         ('sync', '2026-12-14', 'error', '2026-12-14T09:00:00Z'),
         ('backup', '2026-12-13', 'ok', '2026-12-13T03:00:00Z')`,
    );
    const c = criarCliente(h2.db, new Date("2026-12-14T12:00:00Z"));
    const r = await c.chamar("get_status", {});
    const s = sc(r);
    expect(s.whoop).toEqual({
      connection: "connected",
      last_sync_at: "2026-12-14T08:00:00.000Z",
      last_day_with_data: "2026-12-12",
    });
    expect(s.oura).toEqual({
      connection: "needs_relogin",
      last_sync_at: "2026-12-13T08:00:00.000Z",
      last_day_with_data: "2026-12-13",
    });
    expect(s.shortcuts).toEqual({ last_seen_at: "2026-12-14T11:00:00.000Z", stale: false });
    expect(s.documents).toEqual({ unread: 1, pending: 2, read_error: 1 });
    expect(s.jobs).toEqual([
      { job: "backup", status: "ok", started_at: "2026-12-13T03:00:00.000Z" },
      { job: "sync", status: "error", started_at: "2026-12-14T09:00:00.000Z" },
    ]);
    expect(tamanho(r)).toBeLessThan(100_000);
    const tarde = criarCliente(h2.db, new Date("2026-12-14T14:30:00Z"));
    expect(sc(await tarde.chamar("get_status", {})).shortcuts.stale).toBe(true);
  });

  it("jobs_heartbeat: nunca houve batimento = stale; limiar de 35 minutos", async () => {
    // O hh_app não apaga linhas: esta base só recebe o batimento do jobs a partir daqui.
    const agora = new Date("2026-12-14T12:00:00Z");
    const c = criarCliente(h2.db, agora);
    expect(sc(await c.chamar("get_status", {})).jobs_heartbeat).toEqual({
      last_seen_at: null,
      stale: true,
    });
    const poe = (iso: string) =>
      h2.db.query(
        `insert into sistema.client_heartbeat (client, last_seen_at) values ('jobs', $1)
         on conflict (client) do update set last_seen_at = excluded.last_seen_at`,
        [iso],
      );
    await poe("2026-12-14T11:25:00Z"); // 35 min exatos: ainda vivo
    expect(sc(await c.chamar("get_status", {})).jobs_heartbeat).toEqual({
      last_seen_at: "2026-12-14T11:25:00.000Z",
      stale: false,
    });
    await poe("2026-12-14T11:24:59Z"); // mais de 35 min
    expect(sc(await c.chamar("get_status", {})).jobs_heartbeat.stale).toBe(true);
  });

  it("jobs_heartbeat: o limiar não depende da hora de Lisboa nem do horário de verão", async () => {
    const poe = (iso: string) =>
      h2.db.query(
        `insert into sistema.client_heartbeat (client, last_seen_at) values ('jobs', $1)
         on conflict (client) do update set last_seen_at = excluded.last_seen_at`,
        [iso],
      );
    // Noite (03:00 em Lisboa): os Atalhos não ficam stale, o jobs fica (corre de 15 em 15 minutos, 24 h).
    const noite = criarCliente(h2.db, new Date("2026-12-14T03:00:00Z"));
    await poe("2026-12-14T02:00:00Z");
    expect(sc(await noite.chamar("get_status", {})).jobs_heartbeat.stale).toBe(true);
    // Mudança de hora (29/03/2026, 01:00 UTC = 02:00 em Lisboa): 20 min depois continua vivo.
    const mudanca = criarCliente(h2.db, new Date("2026-03-29T01:10:00Z"));
    await poe("2026-03-29T00:50:00Z");
    expect(sc(await mudanca.chamar("get_status", {})).jobs_heartbeat.stale).toBe(false);
  });

  it("com OURA_ENABLED=false diz 'Oura desligada' (os dados já guardados continuam à vista)", async () => {
    const c = criarCliente(h2.db, new Date("2026-12-14T12:00:00Z"), {}, { OURA_ENABLED: "false" });
    const s = sc(await c.chamar("get_status", {}));
    expect(s.oura).toMatchObject({ connection: "disabled", note: "Oura desligada" });
    // O que já estava gravado continua à vista.
    expect(s.oura).toHaveProperty("last_sync_at");
    expect(s.whoop.connection).not.toBe("disabled");
    expect(s.whoop.note).toBeUndefined();
    // Ligada (omissão): sem nota.
    const ligada = criarCliente(h2.db, new Date("2026-12-14T12:00:00Z"));
    const normal = sc(await ligada.chamar("get_status", {}));
    expect(normal.oura.connection).not.toBe("disabled");
    expect(normal.oura.note).toBeUndefined();
  });
});
