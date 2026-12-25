import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { generate, type GeneratedData } from "../../src/seed/generate.js";
import {
  createOuraClient,
  OURA_COLLECTIONS,
  OuraApiError,
  type OuraPage,
} from "../../src/sync/oura.js";
import { startFakeOuraApi, type FakeOuraApi } from "../helpers/fake-oura-api.js";

let data: GeneratedData;
let api: FakeOuraApi;
beforeAll(() => {
  data = generate({ seed: "cliente-oura", anchorDate: "2026-12-14", days: 90 });
});
afterEach(async () => {
  await api.close();
});

/** Relógio falso: dormir só avança o tempo (nenhum teste espera de verdade). */
function relogio() {
  let t = Date.parse("2026-12-14T12:00:00Z");
  const esperas: number[] = [];
  return {
    now: () => t,
    sleep: async (ms: number) => {
      esperas.push(ms);
      t += ms;
    },
    esperas,
  };
}

async function todas(it: AsyncGenerator<OuraPage>): Promise<OuraPage[]> {
  const out: OuraPage[] = [];
  for await (const p of it) out.push(p);
  return out;
}

const INTERVALO = { start: "2026-09-01", end: "2026-12-15" };
const dias = (d: GeneratedData) => d.oura.map((x) => x.day).sort();

describe("cliente da Oura v2", () => {
  it("pagina com next_token e devolve o corpo tal como veio", async () => {
    api = await startFakeOuraApi(data.oura);
    const c = createOuraClient({ baseUrl: api.baseUrl, getToken: async () => "tok", ...relogio() });
    const paginas = await todas(c.pages("daily_readiness", INTERVALO));
    expect(paginas.reduce((n, p) => n + p.records.length, 0)).toBe(data.oura.length);
    expect(paginas.length).toBe(Math.ceil(data.oura.length / 25));
    expect(paginas[0]?.raw).toMatchObject({
      data: expect.any(Array),
      next_token: expect.any(String),
    });
    const pedidos = api.requests.filter((q) => q.path === "/v2/usercollection/daily_readiness");
    expect(pedidos[0]?.params.get("next_token")).toBeNull();
    expect(pedidos[1]?.params.get("next_token")).toBeTruthy();
    expect(pedidos[0]?.authorization).toBe("Bearer tok");
    // A Oura exige User-Agent em todos os pedidos.
    expect(pedidos.every((q) => q.userAgent === "health-hub")).toBe(true);
  });

  describe("contrato dos parâmetros de data (ADR 0004: a confirmar no primeiro uso real)", () => {
    it("cada coleção usa /v2/usercollection/<nome> com start_date e end_date, nunca *_datetime", async () => {
      api = await startFakeOuraApi(data.oura);
      const c = createOuraClient({ baseUrl: api.baseUrl, getToken: async () => "t", ...relogio() });
      const nomes = Object.keys(OURA_COLLECTIONS) as (keyof typeof OURA_COLLECTIONS)[];
      expect(nomes.sort()).toEqual(
        [
          "daily_activity",
          "daily_readiness",
          "daily_sleep",
          "daily_spo2",
          "daily_stress",
          "sleep",
          "workout",
        ].sort(),
      );
      for (const e of nomes) await todas(c.pages(e, { start: "2026-12-01", end: "2026-12-03" }));
      expect(new Set(api.requests.map((q) => q.path))).toEqual(
        new Set(nomes.map((e) => `/v2/usercollection/${e}`)),
      );
      for (const q of api.requests) {
        expect(q.params.get("start_date")).toBe("2026-12-01");
        expect(q.params.get("end_date")).toBe("2026-12-03");
        expect(q.params.has("start_datetime")).toBe(false);
        expect(q.params.has("end_datetime")).toBe(false);
      }
    });

    it("o heartrate é o endpoint diferente: start_datetime e end_datetime, nunca start_date", async () => {
      api = await startFakeOuraApi(data.oura);
      const c = createOuraClient({ baseUrl: api.baseUrl, getToken: async () => "t", ...relogio() });
      const lotes: unknown[][] = [];
      for await (const l of c.heartrate({
        startDatetime: "2026-12-01T00:00:00+00:00",
        endDatetime: "2026-12-02T00:00:00+00:00",
      }))
        lotes.push(l);
      expect(lotes).toEqual([[]]);
      const q = api.requests[0];
      expect(q?.path).toBe("/v2/usercollection/heartrate");
      expect(q?.params.get("start_datetime")).toBe("2026-12-01T00:00:00+00:00");
      expect(q?.params.get("end_datetime")).toBe("2026-12-02T00:00:00+00:00");
      expect(q?.params.has("start_date")).toBe(false);
      expect(q?.params.has("end_date")).toBe(false);
    });

    it("o servidor falso recusa o formato trocado (é isto que o contrato assume)", async () => {
      api = await startFakeOuraApi(data.oura);
      const get = (caminho: string) =>
        fetch(`${api.baseUrl}${caminho}`, {
          headers: { authorization: "Bearer t", "user-agent": "health-hub" },
        }).then((r) => r.status);
      expect(
        await get("/v2/usercollection/daily_sleep?start_date=2026-12-01&end_date=2026-12-02"),
      ).toBe(200);
      expect(
        await get(
          "/v2/usercollection/daily_sleep?start_datetime=2026-12-01T00:00:00Z&end_datetime=2026-12-02T00:00:00Z",
        ),
      ).toBe(400);
      expect(
        await get(
          "/v2/usercollection/daily_sleep?start_date=2026-12-01T00:00:00Z&end_date=2026-12-02",
        ),
      ).toBe(400);
      expect(
        await get(
          "/v2/usercollection/heartrate?start_datetime=2026-12-01T00:00:00Z&end_datetime=2026-12-02T00:00:00Z",
        ),
      ).toBe(200);
      expect(
        await get("/v2/usercollection/heartrate?start_date=2026-12-01&end_date=2026-12-02"),
      ).toBe(400);
    });

    it("limite de end_date: o falso assume inclusivo (o dia de end_date entra); start_date também", async () => {
      api = await startFakeOuraApi(data.oura);
      const c = createOuraClient({ baseUrl: api.baseUrl, getToken: async () => "t", ...relogio() });
      const d = dias(data)[40] as string;
      const so = await todas(c.pages("daily_sleep", { start: d, end: d }));
      const regs = so.flatMap((p) => p.records) as { day: string }[];
      expect(regs.map((r) => r.day)).toEqual([d]);
    });

    it("limite de end_date: a hipótese contrária (exclusivo) também fica coberta", async () => {
      api = await startFakeOuraApi(data.oura, { endDateInclusive: false });
      const c = createOuraClient({ baseUrl: api.baseUrl, getToken: async () => "t", ...relogio() });
      const d = dias(data)[40] as string;
      const seguinte = dias(data)[41] as string;
      const vazio = await todas(c.pages("daily_sleep", { start: d, end: d }));
      expect(vazio.flatMap((p) => p.records)).toEqual([]);
      const um = await todas(c.pages("daily_sleep", { start: d, end: seguinte }));
      expect((um.flatMap((p) => p.records) as { day: string }[]).map((r) => r.day)).toEqual([d]);
    });
  });

  it("respeita 5000 pedidos em 5 minutos: espera até haver folga na janela", async () => {
    api = await startFakeOuraApi(data.oura);
    const r = relogio();
    const c = createOuraClient({
      baseUrl: api.baseUrl,
      getToken: async () => "t",
      maxRequestsPerWindow: 3,
      ...r,
    });
    for (let i = 0; i < 7; i++)
      await todas(c.pages("daily_sleep", { start: "2026-12-01", end: "2026-12-01" }));
    expect(r.esperas.length).toBeGreaterThan(0);
    expect(r.now() - Date.parse("2026-12-14T12:00:00Z")).toBeGreaterThanOrEqual(2 * 300_000);
  });

  it("limite por omissão: 5000 em 5 minutos (o 5001.º espera)", async () => {
    api = await startFakeOuraApi(data.oura);
    const r = relogio();
    let n = 0;
    const c = createOuraClient({
      baseUrl: api.baseUrl,
      getToken: async () => "t",
      fetch: async () =>
        new Response(JSON.stringify({ data: [], next_token: null }), { status: 200 }),
      ...r,
    });
    for (; n < 5000; n++) await todas(c.pages("sleep", INTERVALO));
    expect(r.esperas).toEqual([]);
    await todas(c.pages("sleep", INTERVALO));
    expect(r.esperas.length).toBe(1);
  });

  it("429 com Retry-After espera o que a Oura pede; sem ele, backoff e desiste à 5.ª tentativa", async () => {
    api = await startFakeOuraApi(data.oura);
    api.intercept((_q, n) => (n === 1 ? { status: 429, headers: { "retry-after": "7" } } : null));
    const r = relogio();
    const c = createOuraClient({ baseUrl: api.baseUrl, getToken: async () => "t", ...r });
    await todas(c.pages("daily_sleep", { start: "2026-12-01", end: "2026-12-01" }));
    expect(r.esperas).toEqual([7000]);
    expect(c.requestCount()).toBe(2);

    api.intercept(() => ({ status: 429 }));
    const r2 = relogio();
    const c2 = createOuraClient({ baseUrl: api.baseUrl, getToken: async () => "t", ...r2 });
    await expect(todas(c2.pages("sleep", INTERVALO))).rejects.toMatchObject({
      code: "rate_limited",
    });
    expect(r2.esperas).toEqual([1000, 2000, 4000, 8000]);
    expect(c2.requestCount()).toBe(5);
  });

  it("5xx repete e recupera; 401, 403 e 400 não repetem e têm códigos distintos", async () => {
    api = await startFakeOuraApi(data.oura);
    api.intercept((_q, n) => (n <= 2 ? { status: 503 } : null));
    const c = createOuraClient({ baseUrl: api.baseUrl, getToken: async () => "t", ...relogio() });
    await todas(c.pages("daily_sleep", { start: "2026-12-01", end: "2026-12-01" }));
    expect(c.requestCount()).toBe(3);
    for (const [status, code] of [
      [401, "unauthorized"],
      [403, "forbidden"],
      [400, "rejected"],
    ] as const) {
      api.intercept(() => ({ status }));
      const x = createOuraClient({ baseUrl: api.baseUrl, getToken: async () => "t", ...relogio() });
      await expect(todas(x.pages("sleep", INTERVALO))).rejects.toMatchObject({ code });
      expect(x.requestCount()).toBe(1);
    }
  });

  it("pede o token antes de cada pedido e deixa subir os erros dele", async () => {
    api = await startFakeOuraApi(data.oura);
    let n = 0;
    const c = createOuraClient({
      baseUrl: api.baseUrl,
      getToken: async () => `tok-${++n}`,
      ...relogio(),
    });
    await todas(c.pages("sleep", INTERVALO));
    expect(api.requests.map((q) => q.authorization)).toEqual(
      api.requests.map((_q, i) => `Bearer tok-${i + 1}`),
    );
    const falha = new Error("ligação");
    const c2 = createOuraClient({
      baseUrl: api.baseUrl,
      getToken: async () => {
        throw falha;
      },
      ...relogio(),
    });
    await expect(todas(c2.pages("sleep", INTERVALO))).rejects.toBe(falha);
  });

  it("uma resposta sem 'data' ou um next_token repetido é bad_response; o erro não leva o corpo", async () => {
    api = await startFakeOuraApi(data.oura);
    const c = createOuraClient({
      baseUrl: api.baseUrl,
      getToken: async () => "t",
      fetch: async () =>
        new Response(JSON.stringify({ data: [], next_token: "igual" }), { status: 200 }),
      ...relogio(),
    });
    await expect(todas(c.pages("sleep", INTERVALO))).rejects.toBeInstanceOf(OuraApiError);
    const c2 = createOuraClient({
      baseUrl: api.baseUrl,
      getToken: async () => "t",
      fetch: async () =>
        new Response(JSON.stringify({ nada: 1, segredo: "dado-de-saude" }), { status: 200 }),
      ...relogio(),
    });
    const erro = await todas(c2.pages("sleep", INTERVALO)).catch((e: unknown) => e as OuraApiError);
    expect(erro).toMatchObject({ code: "bad_response", message: "oura: bad_response" });
  });
});
