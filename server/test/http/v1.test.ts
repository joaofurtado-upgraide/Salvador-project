import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadConfig } from "../../src/config.js";
import { addSupplement, updateSupplement } from "../../src/domain/supplements.js";
import { createApp } from "../../src/http/app.js";
import { createTokenRateLimiter } from "../../src/http/auth.js";
import { createMigratedDatabase, type TestDatabase } from "../helpers/db.js";
import { ctx, openAppDb } from "../helpers/domain.js";
import { novaChave, novoTokenAtalhos, rpc } from "../helpers/mcp.js";

const mcp = novaChave();
const sc = novoTokenAtalhos();
let tdb: TestDatabase;
let h: ReturnType<typeof openAppDb>;
let agora = new Date("2026-12-14T09:00:07Z");
let app: ReturnType<typeof createApp>;

beforeAll(async () => {
  tdb = await createMigratedDatabase();
  h = openAppDb(tdb.appUrl);
  app = montar();
});
afterAll(async () => {
  await h.pool.end();
  await tdb.drop();
});

function montar(extra: Partial<Parameters<typeof createApp>[0]> = {}) {
  return createApp({
    config: loadConfig({
      NODE_ENV: "test",
      MCP_API_KEY_SHA256: mcp.sha256,
      SHORTCUTS_TOKEN_SHA256: sc.sha256,
    }),
    db: h.db,
    now: () => agora,
    ...extra,
  });
}

interface Resp {
  status: number;
  headers: Headers;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  body: any;
}

async function v1(
  path: string,
  o: {
    method?: string;
    token?: string | null;
    headers?: Record<string, string>;
    body?: unknown;
    raw?: string;
    app?: ReturnType<typeof createApp>;
  } = {},
): Promise<Resp> {
  const headers: Record<string, string> = { ...o.headers };
  if (o.token !== null) headers["Authorization"] = `Bearer ${o.token ?? sc.token}`;
  let body: string | undefined;
  if (o.raw !== undefined) body = o.raw;
  else if (o.body !== undefined) {
    body = JSON.stringify(o.body);
    headers["Content-Type"] ??= "application/json";
  }
  const res = await (o.app ?? app).request(path, {
    method: o.method ?? (body !== undefined ? "POST" : "GET"),
    headers,
    ...(body !== undefined ? { body } : {}),
  });
  const texto = await res.text();
  return { status: res.status, headers: res.headers, body: texto ? JSON.parse(texto) : null };
}

const linhas = async (sql: string, p: unknown[] = []) => (await h.db.query(sql, p)).rows;

describe("autenticação e formato", () => {
  it("GET /v1/ping com o token certo", async () => {
    const r = await v1("/v1/ping");
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ ok: true, message: "Health Hub ligado." });
  });

  it("401 sem token, com token errado e com esquema errado, no formato de erro", async () => {
    for (const o of [{ token: null }, { token: "hh_sc_errado" }]) {
      const r = await v1("/v1/ping", o);
      expect(r.status).toBe(401);
      expect(r.body.ok).toBe(false);
      expect(r.body.error.code).toBe("unauthorized");
      expect(typeof r.body.error.message).toBe("string");
    }
    const basic = await v1("/v1/ping", {
      token: null,
      headers: { Authorization: `Basic ${sc.token}` },
    });
    expect(basic.status).toBe(401);
  });

  it("a chave do MCP não vale em /v1 e o token dos Atalhos não vale em /mcp", async () => {
    expect((await v1("/v1/ping", { token: mcp.key })).status).toBe(401);
    expect((await v1("/v1/due", { token: mcp.key })).status).toBe(401);
    const r = await rpc(app, sc.token, "tools/list");
    expect(r.status).toBe(401);
    expect((await rpc(app, mcp.key, "tools/list")).status).toBe(200);
  });

  it("sem SHORTCUTS_TOKEN_SHA256 configurado, /v1 recusa tudo", async () => {
    const semToken = createApp({
      config: loadConfig({ NODE_ENV: "test", MCP_API_KEY_SHA256: mcp.sha256 }),
      db: h.db,
    });
    expect((await v1("/v1/ping", { app: semToken })).status).toBe(401);
  });

  it("rota desconhecida em /v1: 404 no formato de erro", async () => {
    const r = await v1("/v1/nada");
    expect(r.status).toBe(404);
    expect(r.body).toMatchObject({ ok: false, error: { code: "not_found" } });
  });

  it("muitas falhas de autenticação do mesmo IP: 429", async () => {
    const a = montar();
    const falhar = () =>
      v1("/v1/ping", { token: "hh_sc_errado", headers: { "x-forwarded-for": "7.7.7.7" }, app: a });
    for (let i = 0; i < 20; i++) expect((await falhar()).status).toBe(401);
    const r = await falhar();
    expect(r.status).toBe(429);
    expect(r.body.error.code).toBe("rate_limited");
    // o token certo nunca é bloqueado pelas falhas
    expect(
      (await v1("/v1/ping", { app: a, headers: { "x-forwarded-for": "7.7.7.7" } })).status,
    ).toBe(200);
  });

  it("limite de 120 pedidos por hora por token: 429 ao 121.º, com Retry-After", async () => {
    const a = montar();
    for (let i = 0; i < 120; i++) expect((await v1("/v1/ping", { app: a })).status).toBe(200);
    const r = await v1("/v1/ping", { app: a });
    expect(r.status).toBe(429);
    expect(r.body).toMatchObject({ ok: false, error: { code: "rate_limited" } });
    expect(Number(r.headers.get("retry-after"))).toBeGreaterThan(0);
  });

  it("o limite por token usa o relógio injetado e liberta depois da janela", async () => {
    let t = 1_000_000;
    const a = montar({ tokenLimiter: createTokenRateLimiter({ max: 2, now: () => t }) });
    expect((await v1("/v1/ping", { app: a })).status).toBe(200);
    expect((await v1("/v1/ping", { app: a })).status).toBe(200);
    expect((await v1("/v1/ping", { app: a })).status).toBe(429);
    t += 3_600_001;
    expect((await v1("/v1/ping", { app: a })).status).toBe(200);
  });
});

describe("GET /v1/due", () => {
  it("sem suplementos: due false e prompts vazio (e atualiza o heartbeat)", async () => {
    const r = await v1("/v1/due");
    expect(r.status).toBe(200);
    expect(r.body).toEqual({
      ok: true,
      message: "Nada para tomar agora.",
      due: false,
      prompts: [],
    });
    const hb = await linhas(
      "select last_seen_at from sistema.client_heartbeat where client = 'shortcuts'",
    );
    expect(hb).toHaveLength(1);
  });

  it("com suplementos pendentes devolve o aviso; repetir na mesma hora dá o mesmo prompt_id", async () => {
    await addSupplement(h.db, ctx, {
      name: "D3+K2",
      dose: "1 cápsula",
      block: "manha",
      started_on: "2026-12-01",
      reminder_delay_min: 360,
    });
    await addSupplement(h.db, ctx, {
      name: "Ómega-3",
      dose: "2 cápsulas",
      block: "manha",
      started_on: "2026-12-01",
      reminder_delay_min: 360,
    });
    const a = await v1("/v1/due");
    expect(a.body.due).toBe(true);
    expect(a.body.prompts).toHaveLength(1);
    expect(a.body.prompts[0]).toMatchObject({
      prompt_id: "2026-12-14.manha.h09",
      block: "manha",
      message: "Manhã: D3+K2, Ómega-3",
    });
    expect(a.body.prompts[0].items).toEqual([
      { supplement_id: expect.any(String), name: "D3+K2", dose: "1 cápsula" },
      { supplement_id: expect.any(String), name: "Ómega-3", dose: "2 cápsulas" },
    ]);
    agora = new Date("2026-12-14T09:20:00Z");
    const b = await v1("/v1/due");
    expect(b.body.prompts[0].prompt_id).toBe(a.body.prompts[0].prompt_id);
    const l = await linhas(
      "select prompt_id, source, issued_hour from sistema.reminder_prompt where day = '2026-12-14'",
    );
    expect(l).toEqual([{ prompt_id: "2026-12-14.manha.h09", source: "auto", issued_hour: 9 }]);
  });

  it("depois de um /v1/due o get_status mostra os Atalhos com last_seen_at", async () => {
    const r = await rpc(app, mcp.key, "tools/call", { name: "get_status", arguments: {} });
    const s = r.body.result.structuredContent.shortcuts;
    expect(s.last_seen_at).toBe("2026-12-14T09:20:00.000Z");
    expect(s.stale).toBe(false);
  });

  it("X-Device-Time válido define a hora local pelo desvio; inválido é ignorado", async () => {
    agora = new Date("2026-12-14T09:00:07Z");
    const r = await v1("/v1/due?source=manual", {
      headers: { "X-Device-Time": "2026-12-14T11:00:07+02:00", "X-Shortcut-Version": "1" },
    });
    expect(r.body.prompts[0].prompt_id).toBe("2026-12-14.manha.m11");
    const lixo = await v1("/v1/due?source=manual", { headers: { "X-Device-Time": "ontem" } });
    expect(lixo.body.prompts[0].prompt_id).toBe("2026-12-14.manha.m09");
  });

  it("um desvio que muda o dia local (+14:00 às 23:00 UTC) usa o dia do dispositivo", async () => {
    agora = new Date("2026-12-14T23:00:07Z");
    const r = await v1("/v1/due?source=manual", {
      headers: { "X-Device-Time": "2026-12-15T13:00:07+14:00" },
    });
    // às 23:00 UTC ainda é dia 14 em Lisboa, mas no dispositivo já é 13:00 de dia 15
    expect(r.body.prompts.map((p: { prompt_id: string }) => p.prompt_id)).toEqual([
      "2026-12-15.manha.m13",
    ]);
    agora = new Date("2026-12-14T09:00:07Z");
  });

  it("source inválido: 400", async () => {
    const r = await v1("/v1/due?source=tudo");
    expect(r.status).toBe(400);
    expect(r.body).toMatchObject({ ok: false, error: { code: "invalid_request" } });
  });
});

describe("POST /v1/intake", () => {
  const pedido = (corpo: unknown, o: Parameters<typeof v1>[1] = {}) =>
    v1("/v1/intake", { body: corpo, ...o });

  it('"taken": grava as tomas do aviso, marca o aviso e é idempotente', async () => {
    agora = new Date("2026-12-14T09:03:11Z");
    const r = await pedido({
      prompt_id: "2026-12-14.manha.h09",
      answer: "taken",
      answered_at: "2026-12-14T09:03:11+00:00",
    });
    expect(r.status).toBe(200);
    expect(r.body).toEqual({
      ok: true,
      message: "Registado: manhã tomada.",
      recorded: 2,
      next_reminder_at: null,
      replayed: false,
    });
    const i = await linhas("select status from factos.intake where day = '2026-12-14'");
    expect(i).toEqual([{ status: "taken" }, { status: "taken" }]);
    const p = await linhas(
      "select answer, answered_at from sistema.reminder_prompt where prompt_id = '2026-12-14.manha.h09'",
    );
    expect(p[0]).toMatchObject({ answer: "taken" });
    const repetido = await pedido({ prompt_id: "2026-12-14.manha.h09", answer: "taken" });
    expect(repetido.status).toBe(200);
    expect(repetido.body).toMatchObject({ recorded: 0, replayed: true });
    expect(await linhas("select 1 from factos.intake where day = '2026-12-14'")).toHaveLength(2);
  });

  it("depois de tomado, o aviso nunca mais volta nesse dia", async () => {
    for (const h of [10, 15, 20]) {
      agora = new Date(`2026-12-14T${h}:00:05Z`);
      expect((await v1("/v1/due")).body).toMatchObject({ ok: true, due: false, prompts: [] });
    }
  });

  it('S4: "não tomei" com atraso de 6 h: nada até passar o atraso, depois volta', async () => {
    await addSupplement(h.db, ctx, {
      name: "Zinco",
      dose: "1",
      block: "almoco",
      started_on: "2026-12-01",
      reminder_delay_min: 360,
    });
    agora = new Date("2026-12-14T13:00:04Z");
    const a = await v1("/v1/due");
    expect(a.body.prompts[0].prompt_id).toBe("2026-12-14.almoco.h13");
    agora = new Date("2026-12-14T13:05:00Z");
    const r = await pedido({ prompt_id: "2026-12-14.almoco.h13", answer: "not_taken" });
    expect(r.body).toMatchObject({
      ok: true,
      recorded: 1,
      replayed: false,
      next_reminder_at: "2026-12-14T19:00:00.000Z",
      message: "Fica para mais tarde. Volto a lembrar às 19h.",
    });
    for (const hora of [14, 15, 16, 17, 18]) {
      agora = new Date(`2026-12-14T${hora}:00:04Z`);
      expect((await v1("/v1/due")).body.prompts, `às ${hora}h`).toEqual([]);
    }
    agora = new Date("2026-12-14T19:00:04Z");
    const volta = await v1("/v1/due");
    expect(volta.body.prompts).toHaveLength(1);
    expect(volta.body.prompts[0].prompt_id).toBe("2026-12-14.almoco.h19");
    // "não tomei" nunca substitui uma toma já feita
    await h.db.query(
      `update factos.intake set status = 'taken' where day = '2026-12-14'
         and block = 'almoco'`,
    );
    const depois = await pedido({ prompt_id: "2026-12-14.almoco.h19", answer: "not_taken" });
    expect(depois.body).toMatchObject({ recorded: 0, replayed: true });
  });

  it("prompt desconhecido ou de outro dia: 404 prompt_expired", async () => {
    const desconhecido = await pedido({ prompt_id: "2026-12-14.manha.h03", answer: "taken" });
    expect(desconhecido.status).toBe(404);
    expect(desconhecido.body).toMatchObject({ ok: false, error: { code: "prompt_expired" } });
    agora = new Date("2026-12-15T09:00:00Z");
    const ontem = await pedido({ prompt_id: "2026-12-14.manha.h09", answer: "not_taken" });
    expect(ontem.status).toBe(404);
    expect(ontem.body.error.code).toBe("prompt_expired");
    agora = new Date("2026-12-14T09:00:07Z");
  });

  it("corpo inválido: 400; content-type errado: 415; corpo enorme: 413", async () => {
    for (const corpo of [
      {},
      { prompt_id: "x" },
      { prompt_id: "x", answer: "talvez" },
      { prompt_id: "x", answer: "taken", extra: 1 },
      { prompt_id: "x", answer: "taken", answered_at: "ontem" },
      { prompt_id: 5, answer: "taken" },
    ]) {
      const r = await pedido(corpo);
      expect(r.status, JSON.stringify(corpo)).toBe(400);
      expect(r.body).toMatchObject({ ok: false, error: { code: "invalid_request" } });
    }
    const json = await pedido(undefined, {
      raw: "{não é json",
      headers: { "Content-Type": "application/json" },
    });
    expect(json.status).toBe(400);
    const tipo = await pedido(undefined, {
      raw: "prompt_id=x",
      headers: { "Content-Type": "text/plain" },
    });
    expect(tipo.status).toBe(415);
    expect(tipo.body.error.code).toBe("unsupported_media_type");
    const grande = await pedido(undefined, {
      raw: JSON.stringify({ prompt_id: "x".repeat(20_000), answer: "taken" }),
      headers: { "Content-Type": "application/json" },
    });
    expect(grande.status).toBe(413);
  });
});

describe("source=manual e mudança de bloco", () => {
  it("manual devolve tudo o que está pendente, ignora atrasos e resolve-se em /v1/intake", async () => {
    await addSupplement(h.db, ctx, {
      name: "Cálcio",
      dose: "1",
      block: "jantar",
      started_on: "2026-12-01",
      reminder_delay_min: 720,
    });
    agora = new Date("2026-12-14T21:00:00Z");
    const a = await v1("/v1/due?source=manual");
    expect(a.body.prompts.map((p: { prompt_id: string }) => p.prompt_id)).toEqual([
      "2026-12-14.jantar.m21",
    ]);
    const r = await v1("/v1/intake", {
      body: { prompt_id: "2026-12-14.jantar.m21", answer: "not_taken" },
    });
    expect(r.status).toBe(200);
    expect(r.body.next_reminder_at).toBeNull();
    const l = await linhas(
      "select source, answer from sistema.reminder_prompt where prompt_id = '2026-12-14.jantar.m21'",
    );
    expect(l).toEqual([{ source: "manual", answer: "not_taken" }]);
  });

  it("o aviso manual não conta para os atrasos do modo auto", async () => {
    const auto = await v1("/v1/due");
    expect(auto.body.prompts.map((p: { prompt_id: string }) => p.prompt_id)).toEqual([
      "2026-12-14.jantar.h21",
    ]);
  });

  it("magnésio que muda para o almoço só a partir de amanhã não é devido no almoço hoje", async () => {
    const mg = await addSupplement(h.db, ctx, {
      name: "Magnésio",
      dose: "200 mg",
      block: "noite",
      started_on: "2026-12-01",
    });
    await updateSupplement(h.db, ctx, {
      id: mg.id,
      block: "almoco",
      effective_from: "2026-12-15",
    });
    agora = new Date("2026-12-14T14:00:00Z");
    const hoje = await v1("/v1/due?source=manual");
    expect(JSON.stringify(hoje.body)).not.toContain("Magnésio");
    agora = new Date("2026-12-14T23:00:00Z");
    const noite = await v1("/v1/due?source=manual");
    expect(
      noite.body.prompts.find((p: { block: string }) => p.block === "noite")?.message,
    ).toContain("Magnésio");
    // amanhã às 13h está no almoço
    agora = new Date("2026-12-15T13:00:00Z");
    const amanha = await v1("/v1/due?source=manual");
    expect(
      amanha.body.prompts.find((p: { block: string }) => p.block === "almoco")?.message,
    ).toContain("Magnésio");
  });

  it("aviso automático cujo atraso passa a meia-noite: sem próximo lembrete, como diz a mensagem", async () => {
    await addSupplement(h.db, ctx, {
      name: "Vitamina K",
      dose: "1",
      block: "noite",
      started_on: "2026-12-01",
      reminder_delay_min: 720,
    });
    agora = new Date("2026-12-16T23:00:04Z");
    const a = await v1("/v1/due");
    const id = a.body.prompts.find((p: { block: string }) => p.block === "noite").prompt_id;
    agora = new Date("2026-12-16T23:07:00Z");
    const r = await v1("/v1/intake", { body: { prompt_id: id, answer: "not_taken" } });
    expect(r.body.next_reminder_at).toBeNull();
    expect(r.body.message).toBe("Fica para mais tarde. Hoje já não volto a lembrar.");
  });
});
