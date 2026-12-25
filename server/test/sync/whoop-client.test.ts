import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { generate, type GeneratedData } from "../../src/seed/generate.js";
import { createWhoopClient, WhoopApiError, type WhoopPage } from "../../src/sync/whoop.js";
import { startFakeWhoopApi, type FakeWhoopApi } from "../helpers/fake-whoop-api.js";

let data: GeneratedData;
let api: FakeWhoopApi;
beforeAll(() => {
  data = generate({ seed: "cliente-whoop", anchorDate: "2026-12-14", days: 90 });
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

async function todas(it: AsyncGenerator<WhoopPage>): Promise<WhoopPage[]> {
  const out: WhoopPage[] = [];
  for await (const p of it) out.push(p);
  return out;
}

const INTERVALO = { start: "2026-09-01T00:00:00.000Z", end: "2026-12-15T00:00:00.000Z" };

describe("cliente da Whoop v2", () => {
  it("pagina com nextToken, no máximo 25 por página, e devolve o corpo tal como veio", async () => {
    api = await startFakeWhoopApi(data.whoop);
    const r = relogio();
    const c = createWhoopClient({ baseUrl: api.baseUrl, getToken: async () => "tok", ...r });
    const paginas = await todas(c.pages("recovery", INTERVALO));
    const total = paginas.reduce((n, p) => n + p.records.length, 0);
    expect(total).toBe(data.whoop.length);
    expect(paginas.length).toBe(Math.ceil(data.whoop.length / 25));
    expect(Math.max(...paginas.map((p) => p.records.length))).toBeLessThanOrEqual(25);
    expect(paginas[0]?.raw).toMatchObject({ records: expect.any(Array) });
    const pedidos = api.requests.filter((q) => q.path === "/v2/recovery");
    expect(pedidos[0]?.params.get("limit")).toBe("25");
    expect(pedidos[0]?.params.get("start")).toBe(INTERVALO.start);
    expect(pedidos[0]?.params.get("end")).toBe(INTERVALO.end);
    expect(pedidos[0]?.params.get("nextToken")).toBeNull();
    expect(pedidos[1]?.params.get("nextToken")).toBeTruthy();
    expect(pedidos[0]?.authorization).toBe("Bearer tok");
  });

  it("usa os endpoints v2 de cada coleção e das medidas do corpo", async () => {
    api = await startFakeWhoopApi(data.whoop);
    const c = createWhoopClient({ baseUrl: api.baseUrl, getToken: async () => "t", ...relogio() });
    for (const e of ["cycle", "recovery", "sleep", "workout"] as const) {
      await todas(c.pages(e, { start: INTERVALO.start, end: "2026-09-02T00:00:00.000Z" }));
    }
    expect(await c.bodyMeasurement()).toMatchObject({ height_meter: expect.any(Number) });
    expect(new Set(api.requests.map((q) => q.path))).toEqual(
      new Set([
        "/v2/cycle",
        "/v2/recovery",
        "/v2/activity/sleep",
        "/v2/activity/workout",
        "/v2/user/measurement/body",
      ]),
    );
  });

  it("respeita 100 pedidos por minuto: espera até haver folga na janela", async () => {
    api = await startFakeWhoopApi(data.whoop);
    const r = relogio();
    const c = createWhoopClient({
      baseUrl: api.baseUrl,
      getToken: async () => "t",
      maxRequestsPerMinute: 3,
      ...r,
    });
    for (let i = 0; i < 7; i++) await c.bodyMeasurement();
    expect(r.esperas.length).toBeGreaterThan(0);
    // Em qualquer janela deslizante de 60 s nunca há mais de 3 pedidos.
    const inicio = Date.parse("2026-12-14T12:00:00Z");
    expect(r.now() - inicio).toBeGreaterThanOrEqual(2 * 60_000);
  });

  it("limite por omissão: 100 por minuto (a 101.ª espera)", async () => {
    api = await startFakeWhoopApi(data.whoop);
    const r = relogio();
    const c = createWhoopClient({ baseUrl: api.baseUrl, getToken: async () => "t", ...r });
    for (let i = 0; i < 100; i++) await c.bodyMeasurement();
    expect(r.esperas).toEqual([]);
    await c.bodyMeasurement();
    expect(r.esperas.length).toBe(1);
  });

  it("429 com Retry-After: espera o que a Whoop pede e repete", async () => {
    api = await startFakeWhoopApi(data.whoop);
    api.intercept((_q, n) => (n === 1 ? { status: 429, headers: { "retry-after": "7" } } : null));
    const r = relogio();
    const c = createWhoopClient({ baseUrl: api.baseUrl, getToken: async () => "t", ...r });
    expect(await c.bodyMeasurement()).toBeTruthy();
    expect(r.esperas).toEqual([7000]);
    expect(c.requestCount()).toBe(2);
  });

  it("maxEsperaMs corta o Retry-After", async () => {
    api = await startFakeWhoopApi(data.whoop);
    api.intercept((_q, n) => (n === 1 ? { status: 429, headers: { "retry-after": "50" } } : null));
    const r = relogio();
    const c = createWhoopClient({
      baseUrl: api.baseUrl,
      getToken: async () => "t",
      maxEsperaMs: 30_000,
      ...r,
    });
    expect(await c.bodyMeasurement()).toBeTruthy();
    expect(r.esperas).toEqual([30_000]);
  });

  it("429 sem Retry-After: backoff exponencial e desiste ao fim de 5 tentativas", async () => {
    api = await startFakeWhoopApi(data.whoop);
    api.intercept(() => ({ status: 429 }));
    const r = relogio();
    const c = createWhoopClient({ baseUrl: api.baseUrl, getToken: async () => "t", ...r });
    await expect(c.bodyMeasurement()).rejects.toMatchObject({ code: "rate_limited" });
    expect(r.esperas).toEqual([1000, 2000, 4000, 8000]);
    expect(c.requestCount()).toBe(5);
  });

  it("5xx repete e recupera; 401 e 400 não repetem", async () => {
    api = await startFakeWhoopApi(data.whoop);
    api.intercept((_q, n) => (n <= 2 ? { status: 503 } : null));
    const c = createWhoopClient({ baseUrl: api.baseUrl, getToken: async () => "t", ...relogio() });
    expect(await c.bodyMeasurement()).toBeTruthy();
    expect(c.requestCount()).toBe(3);

    api.intercept(() => ({ status: 401 }));
    const c2 = createWhoopClient({ baseUrl: api.baseUrl, getToken: async () => "t", ...relogio() });
    await expect(c2.bodyMeasurement()).rejects.toMatchObject({ code: "unauthorized" });
    expect(c2.requestCount()).toBe(1);

    api.intercept(() => ({ status: 400 }));
    const c3 = createWhoopClient({ baseUrl: api.baseUrl, getToken: async () => "t", ...relogio() });
    await expect(c3.bodyMeasurement()).rejects.toMatchObject({ code: "rejected" });
  });

  it("pede o token antes de cada pedido e deixa subir os erros dele", async () => {
    api = await startFakeWhoopApi(data.whoop);
    let n = 0;
    const c = createWhoopClient({
      baseUrl: api.baseUrl,
      getToken: async () => `tok-${++n}`,
      ...relogio(),
    });
    await todas(c.pages("sleep", INTERVALO));
    const sono = api.requests.filter((q) => q.path === "/v2/activity/sleep");
    expect(sono.map((q) => q.authorization)).toEqual(sono.map((_q, i) => `Bearer tok-${i + 1}`));
    const falha = new Error("ligação");
    const c2 = createWhoopClient({
      baseUrl: api.baseUrl,
      getToken: async () => {
        throw falha;
      },
      ...relogio(),
    });
    await expect(c2.bodyMeasurement()).rejects.toBe(falha);
  });

  it("uma resposta sem 'records' ou um nextToken repetido é bad_response", async () => {
    api = await startFakeWhoopApi(data.whoop);
    const c = createWhoopClient({
      baseUrl: api.baseUrl,
      getToken: async () => "t",
      fetch: async () =>
        new Response(JSON.stringify({ records: [], next_token: "igual" }), { status: 200 }),
      ...relogio(),
    });
    await expect(todas(c.pages("cycle", INTERVALO))).rejects.toBeInstanceOf(WhoopApiError);
    const c2 = createWhoopClient({
      baseUrl: api.baseUrl,
      getToken: async () => "t",
      fetch: async () => new Response(JSON.stringify({ nada: 1 }), { status: 200 }),
      ...relogio(),
    });
    await expect(todas(c2.pages("cycle", INTERVALO))).rejects.toMatchObject({
      code: "bad_response",
    });
  });
});
