// Os ecrãs com a FonteMcp (conector simulado): frescura, erros por código, escritas e upload.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { criarApp } from "../src/app.js";
import { datasetKey } from "../src/core/canonico.js";
import { armazemFalso, dataset, graficosFalsos, tick } from "./ajudas.js";

const ds = dataset();
const ARMAZENADO_EM = new Date(2026, 11, 15, 9, 41).getTime();

/** Conector simulado que serve as respostas do dataset (como se fosse o servidor). */
function mcpDoDataset({ falhas = {}, escritas = {}, fileArgs = true } = {}) {
  const mcp = {
    watchers: [],
    chamadas: [],
    watchTool: vi.fn((servidor, tool, entrada, handler) => {
      const falha = falhas[tool];
      const chave = datasetKey(tool, entrada ?? {});
      const w = { tool, entrada, handler, unsub: vi.fn() };
      mcp.watchers.push(w);
      queueMicrotask(() => {
        if (falha) return handler({ type: "error", error: falha });
        const payload = ds.responses[chave];
        // A data de "hoje" no conector é a real, não a âncora: serve a resposta da âncora.
        handler(
          payload === undefined
            ? { type: "error", error: { code: "tool_error", message: "Sem dados." } }
            : { type: "data", result: { payload, cache: { storedAt: ARMAZENADO_EM } } },
        );
      });
      return w.unsub;
    }),
    callTool: vi.fn(async (servidor, tool, entrada) => {
      mcp.chamadas.push({ tool, entrada });
      const r = escritas[tool];
      if (r?.code) throw r;
      return { payload: r ?? {} };
    }),
    listTools: vi.fn(async () => ({ fileArgs })),
    invalidate: vi.fn(),
  };
  return mcp;
}

let raiz;
let apps = [];
beforeEach(() => {
  document.body.innerHTML = '<div id="app"></div>';
  raiz = document.getElementById("app");
});
afterEach(() => {
  for (const a of apps) a.parar();
  apps = [];
  window.location.hash = "";
});

async function abrir(hash, mcp, extra = {}) {
  window.location.hash = hash;
  await tick(5);
  // Com o conector, "hoje" é a data real; usamos um dataset ancorado nela para o simulador.
  const app = criarApp({
    raiz,
    janela: window,
    dataset: ds,
    graficos: graficosFalsos(),
    conectar: async () => mcp,
    armazem: armazemFalso(),
    ...extra,
  });
  apps.push(app);
  await app.iniciar();
  await tick(10);
  return app;
}
const texto = () => raiz.textContent.replace(/\s+/g, " ");

describe("com o conector", () => {
  it("passa da demo para o conector: sem etiqueta Demo e com a hora da última atualização", async () => {
    const mcp = mcpDoDataset();
    // O conector responde com as respostas ancoradas em 2026-12-14: forçamos o "hoje" da fonte.
    vi.useFakeTimers({ toFake: ["Date"], now: new Date(2026, 11, 14, 10, 0) });
    try {
      const app = await abrir("#hoje", mcp);
      expect(app.fonte().kind).toBe("mcp");
      expect(raiz.querySelector(".etiqueta-demo").hidden).toBe(true);
      expect(raiz.querySelector(".frescura").textContent).toBe("Atualizado às 09:41");
      expect(mcp.watchTool).toHaveBeenCalledWith(
        "Health Hub",
        "get_today",
        null,
        expect.any(Function),
      );
      expect(raiz.querySelectorAll(".cartao")).toHaveLength(4);
    } finally {
      vi.useRealTimers();
    }
  });

  it("servidor_não_ligado cai para a demo com explicação", async () => {
    const mcp = mcpDoDataset({ falhas: { get_today: { code: "server_not_connected" } } });
    const app = await abrir("#hoje", mcp);
    expect(app.fonte().kind).toBe("demo");
    expect(raiz.querySelector(".etiqueta-demo").hidden).toBe(false);
    expect(texto()).toContain("O conector Health Hub não está ligado");
    expect(raiz.querySelectorAll(".cartao")).toHaveLength(4);
  });

  it("needs_reauth diz onde voltar a ligar", async () => {
    const mcp = mcpDoDataset({ falhas: { get_today: { code: "needs_reauth" } } });
    await abrir("#hoje", mcp);
    expect(texto()).toContain("Volta a ligar o Health Hub em claude.ai → Definições → Conectores.");
    expect(raiz.querySelector(".cartao")).toBeNull();
  });

  it("approval_required mostra 'Autorizar', que faz uma chamada pontual", async () => {
    const mcp = mcpDoDataset({ falhas: { get_today: { code: "approval_required" } } });
    mcp.callTool = vi.fn(async () => ({ payload: ds.responses["get_today|{}"] }));
    await abrir("#hoje", mcp);
    const botao = [...raiz.querySelectorAll("button")].find((b) => b.textContent === "Autorizar");
    expect(botao).toBeTruthy();
    botao.click();
    await tick(10);
    expect(mcp.callTool).toHaveBeenCalledWith("Health Hub", "get_today", {});
    expect(raiz.querySelectorAll(".cartao")).toHaveLength(4);
  });

  it("erro transitório sem dados oferece tentar outra vez", async () => {
    const mcp = mcpDoDataset({
      falhas: { list_documents: { code: "upstream_error", retryable: false } },
    });
    await abrir("#documentos", mcp);
    expect(texto()).toContain("O servidor não respondeu");
    const antes = mcp.watchTool.mock.calls.length;
    [...raiz.querySelectorAll("button")].find((b) => b.textContent === "Tentar outra vez").click();
    expect(mcp.watchTool.mock.calls.length).toBe(antes + 1);
  });

  it("transitório depois de haver dados mantém-nos e avisa", async () => {
    const mcp = mcpDoDataset();
    await abrir("#documentos", mcp);
    expect(raiz.querySelectorAll(".documento")).toHaveLength(5);
    mcp.watchers
      .find((w) => w.tool === "list_documents")
      .handler({ type: "error", error: { code: "server_unavailable" } });
    expect(raiz.querySelectorAll(".documento")).toHaveLength(5);
    expect(texto()).toContain("Sem atualização");
  });

  it("blocked_by_policy retira os dados e diz que a secção está bloqueada", async () => {
    const mcp = mcpDoDataset();
    await abrir("#documentos", mcp);
    mcp.watchers
      .find((w) => w.tool === "list_documents")
      .handler({ type: "error", error: { code: "blocked_by_policy" } });
    expect(raiz.querySelectorAll(".documento")).toHaveLength(0);
    expect(texto()).toContain("bloqueada pela política");
  });

  it("sair do ecrã cancela as leituras", async () => {
    const mcp = mcpDoDataset();
    await abrir("#hoje", mcp);
    window.location.hash = "#analises";
    window.dispatchEvent(new HashChangeEvent("hashchange"));
    await tick(5);
    expect(
      mcp.watchers
        .filter((w) => w.tool === "get_today")
        .every((w) => w.unsub.mock.calls.length > 0),
    ).toBe(true);
  });
});

describe("escritas permitidas", () => {
  it("set_today_metrics: escolher 4 métricas e guardar", async () => {
    const mcp = mcpDoDataset({
      escritas: {
        set_today_metrics: {
          changed: true,
          metrics: [],
          summary_pt: "Os cartões passam a ser: HRV, passos, sono e FC.",
        },
      },
    });
    await abrir("#hoje", mcp);
    [...raiz.querySelectorAll("button")]
      .find((b) => b.textContent === "Escolher as métricas")
      .click();
    const caixa = (k) => raiz.querySelector(`#esc-${k}`);
    expect(caixa("hrv").checked).toBe(true);
    caixa("whoop_recovery").click();
    const guardar = [...raiz.querySelectorAll("button")].find((b) => b.textContent === "Guardar");
    expect(guardar.disabled).toBe(true);
    caixa("passos").click();
    expect(guardar.disabled).toBe(false);
    guardar.click();
    await tick(10);
    expect(mcp.chamadas).toEqual([
      {
        tool: "set_today_metrics",
        entrada: { metrics: ["sono_duracao", "hrv", "fc_repouso", "passos"] },
      },
    ]);
    expect(texto()).toContain("Os cartões passam a ser");
  });

  it("botão Dossiê: chama build_dossier e mostra a ligação https para abrir", async () => {
    const mcp = mcpDoDataset({
      escritas: {
        build_dossier: {
          dossier_id: "d",
          url: "https://hh.example/v1/dossier/x.1.y",
          expires_at: "2026-12-14T10:15:00.000Z",
          message_pt: "Dossiê gerado. A ligação vale 15 minutos.",
        },
      },
    });
    await abrir("#analises", mcp);
    [...raiz.querySelectorAll("button")].find((b) => b.textContent === "Dossiê").click();
    await tick(20);
    expect(mcp.chamadas).toEqual([{ tool: "build_dossier", entrada: {} }]);
    const a = [...raiz.querySelectorAll("a")].find((x) => x.textContent === "Abrir o dossiê");
    expect(a.getAttribute("href")).toBe("https://hh.example/v1/dossier/x.1.y");
    expect(a.getAttribute("target")).toBe("_blank");
    expect(a.getAttribute("rel")).toContain("noopener");
    expect(texto()).toContain("Dossiê gerado. A ligação vale 15 minutos.");
  });

  it("botão Dossiê: ligação que não é https não abre; erro e autorização aparecem no ecrã", async () => {
    const mcp = mcpDoDataset({
      escritas: { build_dossier: { url: "javascript:alert(1)", message_pt: "Gerado." } },
    });
    await abrir("#analises", mcp);
    [...raiz.querySelectorAll("button")].find((b) => b.textContent === "Dossiê").click();
    await tick(20);
    expect(raiz.querySelector('a[href^="javascript"]')).toBeNull();
    expect([...raiz.querySelectorAll("a")].some((x) => x.textContent === "Abrir o dossiê")).toBe(
      false,
    );

    const mcp2 = mcpDoDataset({ escritas: { build_dossier: { code: "approval_required" } } });
    await abrir("#analises", mcp2);
    [...raiz.querySelectorAll("button")].find((b) => b.textContent === "Dossiê").click();
    await tick(20);
    expect([...raiz.querySelectorAll("button")].some((b) => b.textContent === "Autorizar")).toBe(
      true,
    );
  });

  it("upload: o ficheiro vai por upload_document com $file e a lista recarrega", async () => {
    const mcp = mcpDoDataset({
      escritas: {
        upload_document: {
          document_id: "d",
          status: "unread",
          duplicate: false,
          confirmation_pt: "Guardado. Vou ler e aviso no Claude.",
        },
      },
    });
    await abrir("#documentos", mcp);
    const antes = mcp.watchTool.mock.calls.filter((c) => c[1] === "list_documents").length;
    const entrada = raiz.querySelector('input[type="file"]');
    const f = new File([new Uint8Array(10)], "analises.pdf", { type: "application/pdf" });
    Object.defineProperty(entrada, "files", { value: [f], configurable: true });
    entrada.dispatchEvent(new Event("change"));
    [...raiz.querySelectorAll("button")].find((b) => b.textContent === "Enviar").click();
    await tick(20);
    const chamada = mcp.chamadas.find((c) => c.tool === "upload_document");
    expect(chamada.entrada.filename).toBe("analises.pdf");
    expect(chamada.entrada.content_base64).toEqual({
      $file: { data: f, name: "analises.pdf", type: "application/pdf" },
    });
    expect(texto()).toContain("Guardado. Vou ler e aviso no Claude.");
    expect(mcp.watchTool.mock.calls.filter((c) => c[1] === "list_documents").length).toBe(
      antes + 1,
    );
  });

  it("abrir o original mostra a ligação https devolvida por get_document_link", async () => {
    const mcp = mcpDoDataset();
    mcp.callTool = vi.fn(async () => ({
      payload: {
        document_id: "x",
        available: true,
        url: "https://drive.google.com/file/d/abc/view",
        expires_at: null,
        message_pt: "",
      },
    }));
    await abrir("#documentos", mcp);
    [...raiz.querySelectorAll(".linha-documento")]
      .find((b) => b.textContent.includes("analises-2026-11-30"))
      .click();
    await tick(10);
    const a = raiz.querySelector(".painel-original a");
    expect(a.getAttribute("href")).toBe("https://drive.google.com/file/d/abc/view");
    expect(a.getAttribute("rel")).toContain("noopener");
  });

  it("uma ligação que não seja https nunca vira link", async () => {
    const mcp = mcpDoDataset();
    mcp.callTool = vi.fn(async () => ({
      payload: {
        document_id: "x",
        available: true,
        url: "javascript:alert(1)",
        expires_at: null,
        message_pt: "Sem ligação.",
      },
    }));
    await abrir("#documentos", mcp);
    [...raiz.querySelectorAll(".linha-documento")]
      .find((b) => b.textContent.includes("analises-2026-11-30"))
      .click();
    await tick(10);
    expect(raiz.querySelector(".painel-original a")).toBeNull();
    expect(texto()).toContain("Sem ligação.");
  });
});

describe("autorização e métricas do servidor", () => {
  it("escrita com approval_required: 'Autorizar' repete o upload com o mesmo ficheiro", async () => {
    const mcp = mcpDoDataset();
    let tentativas = 0;
    mcp.callTool = vi.fn(async (servidor, tool, entrada) => {
      mcp.chamadas.push({ tool, entrada });
      tentativas++;
      if (tentativas === 1) throw { code: "approval_required" };
      return { payload: { confirmation_pt: "Guardado." } };
    });
    await abrir("#documentos", mcp);
    const entrada = raiz.querySelector('input[type="file"]');
    const f = new File([new Uint8Array(10)], "x.pdf", { type: "application/pdf" });
    Object.defineProperty(entrada, "files", { value: [f], configurable: true });
    entrada.dispatchEvent(new Event("change"));
    [...raiz.querySelectorAll("button")].find((b) => b.textContent === "Enviar").click();
    await tick(20);
    expect(texto()).toContain("Esta ação precisa da tua autorização.");
    [...raiz.querySelectorAll("button")].find((b) => b.textContent === "Autorizar").click();
    await tick(20);
    expect(texto()).toContain("Guardado.");
    expect(mcp.chamadas).toHaveLength(2);
    expect(mcp.chamadas[1].entrada.content_base64.$file.data).toBe(f);
  });

  it("várias leituras a pedir autorização: um só 'Autorizar' repete todas", async () => {
    const mcp = mcpDoDataset({
      falhas: {
        get_labs: { code: "approval_required" },
      },
    });
    mcp.callTool = vi.fn(async (servidor, tool, entrada) => ({
      payload: ds.responses[datasetKey(tool, entrada)],
    }));
    await abrir("#analises", mcp);
    const botoes = [...raiz.querySelectorAll("button")].filter(
      (b) => b.textContent === "Autorizar",
    );
    expect(botoes).toHaveLength(1);
    botoes[0].click();
    await tick(20);
    expect(mcp.callTool).toHaveBeenCalledTimes(2);
    expect(raiz.querySelectorAll(".marcador")).toHaveLength(33);
  });

  it("ao vivo, os chips vêm de list_metrics; a demo usa o catálogo fixo", async () => {
    const mcp = mcpDoDataset();
    const original = mcp.watchTool.getMockImplementation();
    mcp.watchTool.mockImplementation((s, tool, entrada, handler) => {
      if (tool !== "list_metrics") return original(s, tool, entrada, handler);
      queueMicrotask(() =>
        handler({
          type: "data",
          result: {
            payload: {
              metrics: [
                { key: "whoop_strain", name: "Strain (Whoop)", unit: "0-21", kind: "brand_score" },
                { key: "hrv", name: "HRV", unit: "ms", kind: "physical" },
              ],
            },
          },
        }),
      );
      return () => {};
    });
    await abrir("#metrica-hrv", mcp);
    const chips = [...raiz.querySelectorAll(".chip")].map((c) => c.textContent);
    expect(chips).toEqual(["Strain (Whoop)", "HRV"]);
  });
});
