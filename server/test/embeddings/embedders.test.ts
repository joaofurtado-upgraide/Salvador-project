import { readFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { loadConfig } from "../../src/config.js";
import { EmbeddingsError } from "../../src/embeddings/embedder.js";
import { FakeEmbedder, fakeVector } from "../../src/embeddings/fake.js";
import {
  DEFAULT_MAX_DISTANCE,
  createEmbedder,
  createRagSearch,
  embedWithTimeout,
  ragSearchDeps,
} from "../../src/embeddings/index.js";
import {
  LocalEmbedder,
  TRANSFORMERS_VERSION,
  e5Prefix,
  type FeaturePipeline,
} from "../../src/embeddings/local.js";
import { VoyageEmbedder, parseRetryAfter } from "../../src/embeddings/voyage.js";

const cos = (a: number[], b: number[]) => a.reduce((s, x, i) => s + x * (b[i] ?? 0), 0);
const norma = (v: number[]) => Math.sqrt(v.reduce((s, x) => s + x * x, 0));

describe("FakeEmbedder", () => {
  it("é determinístico, tem 256 dimensões e norma 1", async () => {
    const e = new FakeEmbedder();
    const [a, b] = await e.embed(["colesterol LDL alto", "colesterol LDL alto"], "document");
    expect(a).toEqual(b);
    expect(a).toHaveLength(256);
    expect(e.dimensions).toBe(256);
    expect(norma(a!)).toBeCloseTo(1, 6);
  });

  it("ignora acentos e maiúsculas", () => {
    expect(fakeVector("Glicémia Em JEJUM")).toEqual(fakeVector("glicemia em jejum"));
  });

  it("palavras em comum dão cosseno mais alto", () => {
    const q = fakeVector("tensão arterial elevada");
    const perto = fakeVector("a tensão arterial estava elevada na consulta");
    const longe = fakeVector("magnésio antes de dormir");
    expect(cos(q, perto)).toBeGreaterThan(cos(q, longe));
    expect(cos(q, perto)).toBeGreaterThan(0.3);
  });

  it("texto vazio dá o vetor nulo, sem NaN", () => {
    expect(fakeVector("").every((x) => x === 0)).toBe(true);
  });
});

describe("LocalEmbedder (pipeline simulado)", () => {
  function simulado() {
    const chamadas: string[][] = [];
    const pipe: FeaturePipeline = (texts) => {
      chamadas.push(texts);
      return Promise.resolve({ tolist: () => texts.map(() => [3, 4]) });
    };
    const carregar = vi.fn(() => Promise.resolve(pipe));
    return { chamadas, carregar };
  }

  it("carrega uma só vez e só na primeira chamada, com a cache configurada", async () => {
    const { carregar } = simulado();
    const e = new LocalEmbedder({ model: "m", cacheDir: "/tmp/x", loadPipeline: carregar });
    expect(carregar).not.toHaveBeenCalled();
    await e.embed(["a"], "document");
    await e.embed(["b"], "query");
    expect(carregar).toHaveBeenCalledTimes(1);
    expect(carregar).toHaveBeenCalledWith("m", "/tmp/x", undefined);
  });

  it("põe os prefixos e5 e devolve vetores normalizados", async () => {
    const { chamadas, carregar } = simulado();
    const e = new LocalEmbedder({ loadPipeline: carregar });
    const r = await e.embed(["colesterol"], "document");
    await e.embed(["colesterol"], "query");
    expect(chamadas[0]).toEqual(["passage: colesterol"]);
    expect(chamadas[1]).toEqual(["query: colesterol"]);
    expect(r[0]![0]).toBeCloseTo(0.6, 6);
    expect(e.dimensions).toBe(2);
    // O nome do modelo leva a revisão fixada: outra revisão = outros pedaços (reindexa).
    expect(e.model).toBe("Xenova/multilingual-e5-small@761b726dd34f");
    expect(e.info).toEqual({
      model: "Xenova/multilingual-e5-small",
      revision: "761b726dd34fb83930e26aab4e9ac3899aa1fa78",
      dtype: "q8",
      transformers: TRANSFORMERS_VERSION,
    });
  });

  it("carrega o commit fixado; um modelo sem revisão fixada fica só com o nome", async () => {
    const { carregar } = simulado();
    const e = new LocalEmbedder({ cacheDir: "/c", loadPipeline: carregar });
    await e.embed(["a"], "query");
    expect(carregar).toHaveBeenCalledWith(
      "Xenova/multilingual-e5-small",
      "/c",
      "761b726dd34fb83930e26aab4e9ac3899aa1fa78",
    );
    expect(new LocalEmbedder({ model: "Xenova/bge-m3" }).model).toBe("Xenova/bge-m3");
  });

  it("a versão do transformers registada é a de package.json", () => {
    const pkg = JSON.parse(
      readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), "../../package.json"), "utf8"),
    ) as { dependencies: Record<string, string> };
    expect(pkg.dependencies["@huggingface/transformers"]).toBe(TRANSFORMERS_VERSION);
  });

  it("só os modelos e5 levam prefixo", async () => {
    expect(e5Prefix("query", "Xenova/multilingual-e5-small")).toBe("query: ");
    expect(e5Prefix("document", "intfloat/e5-base")).toBe("passage: ");
    expect(e5Prefix("query", "Xenova/bge-m3")).toBe("");
    const { chamadas, carregar } = simulado();
    await new LocalEmbedder({ model: "Xenova/bge-m3", loadPipeline: carregar }).embed(
      ["a"],
      "query",
    );
    expect(chamadas[0]).toEqual(["a"]);
  });

  it("parte em lotes e preserva a ordem", async () => {
    const { chamadas, carregar } = simulado();
    const e = new LocalEmbedder({ loadPipeline: carregar });
    const r = await e.embed(
      Array.from({ length: 20 }, (_, i) => `t${i}`),
      "document",
    );
    expect(r).toHaveLength(20);
    expect(chamadas.map((c) => c.length)).toEqual([16, 4]);
  });

  it("uma falha de carregamento não fica em cache", async () => {
    let n = 0;
    const e = new LocalEmbedder({
      loadPipeline: () =>
        ++n === 1
          ? Promise.reject(new Error("sem rede"))
          : Promise.resolve(() => Promise.resolve({ tolist: () => [[1, 0]] })),
    });
    await expect(e.embed(["a"], "document")).rejects.toThrow("sem rede");
    expect(await e.embed(["a"], "document")).toEqual([[1, 0]]);
  });
});

describe("VoyageEmbedder (servidor HTTP falso)", () => {
  interface Pedido {
    auth: string | undefined;
    body: { input: string[]; model: string; input_type: string };
  }
  let server: Server;
  let url: string;
  const pedidos: Pedido[] = [];
  let respostas: {
    status: number;
    corpo?: unknown;
    atraso?: number;
    headers?: Record<string, string>;
  }[] = [];

  beforeAll(async () => {
    server = createServer((req, res) => {
      let txt = "";
      req.on("data", (c: Buffer) => (txt += c.toString()));
      req.on("end", () => {
        const body = JSON.parse(txt) as Pedido["body"];
        pedidos.push({ auth: req.headers.authorization, body });
        const r = respostas.shift() ?? {
          status: 200,
          corpo: { data: body.input.map((_, i) => ({ embedding: [i, 1] })) },
        };
        setTimeout(() => {
          res.writeHead(r.status, { "content-type": "application/json", ...r.headers });
          res.end(JSON.stringify(r.corpo ?? {}));
        }, r.atraso ?? 0);
      });
    });
    await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
    url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1/embeddings`;
  });
  afterAll(() => {
    server.closeAllConnections();
    server.close();
  });
  const novo = (extra: object = {}) =>
    new VoyageEmbedder({ apiKey: "chave-ficticia", url, retryDelayMs: 1, ...extra });

  it("envia model, input_type e a chave, e lê data[].embedding", async () => {
    pedidos.length = 0;
    const e = novo();
    const r = await e.embed(["a", "b"], "query");
    expect(r).toEqual([
      [0, 1],
      [1, 1],
    ]);
    expect(pedidos[0]?.auth).toBe("Bearer chave-ficticia");
    expect(pedidos[0]?.body).toEqual({ input: ["a", "b"], model: "voyage-4", input_type: "query" });
    expect(e.dimensions).toBe(2);
  });

  it("lotes de no máximo 128", async () => {
    pedidos.length = 0;
    const r = await novo().embed(
      Array.from({ length: 300 }, (_, i) => `t${i}`),
      "document",
    );
    expect(r).toHaveLength(300);
    expect(pedidos.map((p) => p.body.input.length)).toEqual([128, 128, 44]);
    expect(pedidos[0]?.body.input_type).toBe("document");
  });

  it("repete uma vez em 429 e em 5xx", async () => {
    pedidos.length = 0;
    respostas = [{ status: 429 }];
    expect(await novo().embed(["a"], "document")).toEqual([[0, 1]]);
    expect(pedidos).toHaveLength(2);
    pedidos.length = 0;
    respostas = [{ status: 503 }];
    expect(await novo().embed(["a"], "document")).toEqual([[0, 1]]);
    expect(pedidos).toHaveLength(2);
  });

  it("Retry-After: lê segundos e limita a 10 s", async () => {
    expect(parseRetryAfter("2")).toBe(2000);
    expect(parseRetryAfter("999")).toBe(10_000);
    expect(parseRetryAfter("Wed, 21 Oct 2026 07:28:00 GMT")).toBeUndefined();
    expect(parseRetryAfter(null)).toBeUndefined();
    pedidos.length = 0;
    respostas = [{ status: 429, headers: { "retry-after": "0" } }];
    expect(await novo({ retryDelayMs: 5000 }).embed(["a"], "document")).toEqual([[0, 1]]);
    expect(pedidos).toHaveLength(2); // com 0 s não esperou os 5 s por omissão
  });

  it("401/403 dão embeddings_auth e outros 4xx embeddings_bad_request, sem repetir", async () => {
    for (const [status, code] of [
      [401, "embeddings_auth"],
      [403, "embeddings_auth"],
      [400, "embeddings_bad_request"],
      [422, "embeddings_bad_request"],
    ] as const) {
      pedidos.length = 0;
      respostas = [{ status }];
      await expect(novo().embed(["a"], "document")).rejects.toMatchObject({ code });
      expect(pedidos).toHaveLength(1);
    }
  });

  it("falha à segunda falha, e não repete um 4xx", async () => {
    pedidos.length = 0;
    respostas = [{ status: 500 }, { status: 500 }];
    await expect(novo().embed(["a"], "document")).rejects.toMatchObject({
      code: "embeddings_api_error",
    });
    expect(pedidos).toHaveLength(2);
    pedidos.length = 0;
    respostas = [{ status: 401 }];
    await expect(novo().embed(["a"], "document")).rejects.toBeInstanceOf(EmbeddingsError);
    expect(pedidos).toHaveLength(1);
  });

  it("timeout dá embeddings_timeout (depois de uma repetição)", async () => {
    pedidos.length = 0;
    respostas = [
      { status: 200, atraso: 200 },
      { status: 200, atraso: 200 },
    ];
    await expect(novo({ timeoutMs: 30 }).embed(["a"], "document")).rejects.toMatchObject({
      code: "embeddings_timeout",
    });
    expect(pedidos).toHaveLength(2);
  });

  it("resposta com forma errada ou número de vetores errado", async () => {
    respostas = [{ status: 200, corpo: { data: "x" } }];
    await expect(novo().embed(["a"], "document")).rejects.toMatchObject({
      code: "embeddings_bad_response",
    });
    respostas = [{ status: 200, corpo: { data: [{ embedding: [1] }] } }];
    await expect(novo().embed(["a", "b"], "document")).rejects.toMatchObject({
      code: "embeddings_bad_response",
    });
  });
});

describe("createEmbedder", () => {
  it("escolhe o driver pela configuração", () => {
    expect(createEmbedder(loadConfig({ EMBEDDINGS_DRIVER: "fake" })).model).toBe("fake-hash-256");
    expect(createEmbedder(loadConfig({ EMBEDDINGS_DRIVER: "local" })).model).toBe(
      "Xenova/multilingual-e5-small@761b726dd34f",
    );
    expect(
      createEmbedder(
        loadConfig({
          EMBEDDINGS_DRIVER: "voyage",
          VOYAGE_API_KEY: "k",
          EMBEDDINGS_MODEL: "voyage-4-lite",
        }),
      ).model,
    ).toBe("voyage-4-lite");
  });

  it("voyage com um modelo que não é da Voyage falha no arranque", () => {
    expect(() =>
      loadConfig({
        EMBEDDINGS_DRIVER: "voyage",
        VOYAGE_API_KEY: "k",
        EMBEDDINGS_MODEL: "Xenova/x",
      }),
    ).toThrow(/EMBEDDINGS_MODEL/);
  });

  it("devolve a mesma instância para a mesma configuração (modelo carregado uma vez)", () => {
    const c = loadConfig({ EMBEDDINGS_DRIVER: "local" });
    expect(createEmbedder(c)).toBe(createEmbedder(c));
  });
});

// Teste ao vivo, à mão: descarrega ~120 MB. LIVE_EMBEDDINGS=1 pnpm --filter @health-hub/server test live-local
describe.skipIf(process.env["LIVE_EMBEDDINGS"] !== "1")("LocalEmbedder ao vivo", () => {
  it("multilingual-e5-small: dimensões, norma e proximidade semântica em português", async () => {
    const e = new LocalEmbedder(
      process.env["EMBEDDINGS_CACHE_DIR"] ? { cacheDir: process.env["EMBEDDINGS_CACHE_DIR"] } : {},
    );
    const [q] = await e.embed(["aquele suplemento para dormir"], "query");
    const [perto, longe] = await e.embed(
      ["Glicina 3 g antes de deitar para melhorar o sono.", "Análises ao colesterol total e LDL."],
      "document",
    );
    expect(q).toHaveLength(384);
    expect(norma(q!)).toBeCloseTo(1, 3);
    expect(cos(q!, perto!)).toBeGreaterThan(cos(q!, longe!));
  }, 600_000);
});

describe("tempo limite, limiar e ligação da pesquisa por significado", () => {
  it("embedWithTimeout falha com embeddings_timeout num embedder lento", async () => {
    const lento = {
      model: "lento",
      dimensions: 1,
      embed: () => new Promise<number[][]>((r) => setTimeout(() => r([[1]]), 300)),
    };
    await expect(embedWithTimeout(lento, ["a"], "query", 30)).rejects.toMatchObject({
      code: "embeddings_timeout",
    });
    expect(await embedWithTimeout(lento, ["a"], "query", 2000)).toEqual([[1]]);
  });

  it("o limiar vem da configuração, senão do modelo calibrado, senão não há", () => {
    const local = createEmbedder(loadConfig({ EMBEDDINGS_DRIVER: "local" }));
    expect(DEFAULT_MAX_DISTANCE[local.model]).toBeGreaterThan(0);
    const pelaOmissao = ragSearchDeps(loadConfig({ EMBEDDINGS_DRIVER: "local" }), local);
    expect(pelaOmissao.maxDistance).toBe(DEFAULT_MAX_DISTANCE[local.model]);
    expect(pelaOmissao.timeoutMs).toBe(2000);
    const manual = ragSearchDeps(
      loadConfig({ EMBEDDINGS_DRIVER: "local", EMBEDDINGS_MAX_DISTANCE: "0.3" }),
      local,
    );
    expect(manual.maxDistance).toBe(0.3);
    const fake = ragSearchDeps(loadConfig({ EMBEDDINGS_DRIVER: "fake" }), new FakeEmbedder());
    expect(fake.maxDistance).toBeUndefined();
  });

  it("a api só cria o embedder com RAG_ENABLED=true", () => {
    expect(createRagSearch(loadConfig({ EMBEDDINGS_DRIVER: "fake" }))).toBeUndefined();
    const rag = createRagSearch(loadConfig({ RAG_ENABLED: "true", EMBEDDINGS_DRIVER: "fake" }));
    expect(rag?.embedder?.model).toBe("fake-hash-256");
  });
});
