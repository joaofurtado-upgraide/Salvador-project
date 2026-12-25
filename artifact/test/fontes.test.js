import { describe, expect, it, vi } from "vitest";
import { datasetKey } from "../src/core/canonico.js";
import { diferencaDias } from "../src/core/datas.js";
import { FonteDemo } from "../src/fonte/fonte-demo.js";
import {
  FERRAMENTAS_ESCRITA,
  FERRAMENTAS_LEITURA,
  FonteMcp,
  MANIFESTO,
  obterMcp,
  SERVIDOR,
} from "../src/fonte/fonte-mcp.js";
import { dataset, tick } from "./ajudas.js";

const ds = dataset();

function ler(fonte, tool, args) {
  return new Promise((resolve) => fonte.watch(tool, args, resolve));
}

describe("FonteDemo", () => {
  const fonte = new FonteDemo(ds, { hoje: "2026-12-20" });

  it("responde a todas as chamadas do dataset", async () => {
    for (const chave of Object.keys(ds.responses)) {
      const i = chave.indexOf("|");
      const ev = await ler(fonte, chave.slice(0, i), JSON.parse(chave.slice(i + 1)));
      expect(ev.type, chave).toBe("data");
      expect(ev.data).toEqual(ds.responses[chave]);
    }
  });

  it('o "hoje" das chamadas é a âncora e as datas mostradas deslocam-se até hoje', () => {
    expect(fonte.today()).toBe(ds.anchor);
    expect(fonte.shiftDays()).toBe(diferencaDias("2026-12-20", ds.anchor));
    expect(fonte.kind).toBe("demo");
  });

  it("chamada fora do dataset é um erro claro", async () => {
    const ev = await ler(fonte, "get_today", { date: "1999-01-01" });
    expect(ev.type).toBe("error");
    expect(ev.error.code).toBe("demo_sem_resposta");
  });

  it("devolve cópias: alterar a resposta não estraga o dataset", async () => {
    const a = await ler(fonte, "get_today", {});
    a.data.cards.length = 0;
    const b = await ler(fonte, "get_today", {});
    expect(b.data.cards).toHaveLength(4);
  });

  it("cancelar a leitura antes de chegar não chama o handler", async () => {
    const f = vi.fn();
    fonte.watch("get_today", {}, f)();
    await tick();
    expect(f).not.toHaveBeenCalled();
  });

  it("não escreve nem envia ficheiros", async () => {
    await expect(fonte.call("set_today_metrics", { metrics: [] })).rejects.toMatchObject({
      code: "demo_so_leitura",
    });
    await expect(fonte.upload({})).rejects.toMatchObject({ code: "demo_so_leitura" });
    expect(await fonte.suportaFicheiros()).toBe(false);
  });

  it("o link do original não existe na demo", async () => {
    const r = await fonte.fetch("get_document_link", { id: "x" });
    expect(r.available).toBe(false);
    expect(r.message_pt).toMatch(/demonstração/);
  });

  it("a chave é a do servidor", () => {
    expect(datasetKey("get_today", {})).toBe("get_today|{}");
  });
});

function mcpFalso({ fileArgs = true, respostas = {} } = {}) {
  const watchers = [];
  const mcp = {
    watchers,
    chamadas: [],
    invalidacoes: [],
    watchTool: vi.fn((servidor, tool, entrada, handler) => {
      const w = { servidor, tool, entrada, handler, unsub: vi.fn() };
      watchers.push(w);
      return w.unsub;
    }),
    callTool: vi.fn(async (servidor, tool, entrada) => {
      mcp.chamadas.push({ servidor, tool, entrada });
      const r = respostas[tool];
      if (r instanceof Error || (r && r.code)) throw r;
      return { payload: r ?? { ok: true } };
    }),
    listTools: vi.fn(async () => ({ fileArgs })),
    invalidate: vi.fn((servidor, tool) => mcp.invalidacoes.push([servidor, tool])),
  };
  return mcp;
}

describe("FonteMcp", () => {
  it("o servidor chama-se exatamente Health Hub", () => {
    expect(SERVIDOR).toBe("Health Hub");
  });

  it("manifesto mínimo: leituras do ADR, get_today e só três escritas (a do dossiê não tem efeito clínico); nunca confirm_document", () => {
    const tools = MANIFESTO.mcp.servers[0].tools;
    expect(MANIFESTO.mcp.servers[0].server).toBe("Health Hub");
    expect(tools).toEqual(
      expect.arrayContaining([
        "get_today",
        "get_metrics",
        "get_labs",
        "list_documents",
        "get_document_link",
        "set_today_metrics",
        "upload_document",
        "build_dossier",
      ]),
    );
    expect(FERRAMENTAS_ESCRITA).toEqual(["set_today_metrics", "upload_document", "build_dossier"]);
    expect(tools).not.toContain("get_dossier_data");
    expect(tools).not.toContain("confirm_document");
    expect(tools).not.toContain("reject_document");
    expect(new Set(tools).size).toBe(tools.length);
    expect(FERRAMENTAS_LEITURA.every((t) => !FERRAMENTAS_ESCRITA.includes(t))).toBe(true);
  });

  it("lê com watchTool (input null sem argumentos) e entrega payload e frescura", () => {
    const mcp = mcpFalso();
    const fonte = new FonteMcp(mcp, { hoje: "2026-12-15" });
    const recebido = [];
    fonte.watch("get_today", {}, (e) => recebido.push(e));
    fonte.watch("get_labs", { view: "history" }, () => {});
    expect(mcp.watchTool).toHaveBeenNthCalledWith(
      1,
      "Health Hub",
      "get_today",
      null,
      expect.any(Function),
    );
    expect(mcp.watchTool).toHaveBeenNthCalledWith(
      2,
      "Health Hub",
      "get_labs",
      { view: "history" },
      expect.any(Function),
    );
    mcp.watchers[0].handler({
      type: "data",
      result: { payload: { day: "x" }, cache: { storedAt: 1_700_000_000_000 } },
    });
    expect(recebido).toEqual([{ type: "data", data: { day: "x" }, storedAt: 1_700_000_000_000 }]);
  });

  it("cancelar a leitura chama o unsubscribe", () => {
    const mcp = mcpFalso();
    const parar = new FonteMcp(mcp, { hoje: "2026-12-15" }).watch("get_today", {}, () => {});
    parar();
    expect(mcp.watchers[0].unsub).toHaveBeenCalledTimes(1);
  });

  it("erros chegam classificados por código", () => {
    const mcp = mcpFalso();
    const recebido = [];
    new FonteMcp(mcp, { hoje: "2026-12-15" }).watch("get_today", {}, (e) => recebido.push(e));
    mcp.watchers[0].handler({ type: "error", error: { code: "needs_reauth", message: "x" } });
    expect(recebido[0].error).toMatchObject({ categoria: "reauth" });
  });

  it("erro transitório repete uma vez, com atraso, e depois desiste", () => {
    const mcp = mcpFalso();
    const esperas = [];
    const temporizador = (fn, ms) => {
      esperas.push({ fn, ms });
      return 1;
    };
    const recebido = [];
    new FonteMcp(mcp, { hoje: "2026-12-15", aleatorio: () => 0.5, temporizador }).watch(
      "get_today",
      {},
      (e) => recebido.push(e),
    );
    const erro = { type: "error", error: { code: "server_unavailable", retryable: true } };
    mcp.watchers[0].handler(erro);
    expect(recebido).toEqual([]);
    expect(mcp.watchers[0].unsub).toHaveBeenCalled();
    expect(esperas[0].ms).toBe(1000);
    esperas[0].fn();
    expect(mcp.watchTool).toHaveBeenCalledTimes(2);
    mcp.watchers[1].handler(erro);
    expect(recebido).toHaveLength(1);
    expect(recebido[0].error.categoria).toBe("transitorio");
  });

  it("erro não repetível não volta a tentar", () => {
    const mcp = mcpFalso();
    const recebido = [];
    new FonteMcp(mcp, { hoje: "2026-12-15" }).watch("get_today", {}, (e) => recebido.push(e));
    mcp.watchers[0].handler({ type: "error", error: { code: "upstream_error", retryable: false } });
    expect(mcp.watchTool).toHaveBeenCalledTimes(1);
    expect(recebido).toHaveLength(1);
  });

  it("ferramentas fora do manifesto não chegam à plataforma", async () => {
    const mcp = mcpFalso();
    const fonte = new FonteMcp(mcp, { hoje: "2026-12-15" });
    const ev = await ler(fonte, "confirm_document", { id: "x" });
    expect(ev.error.code).toBe("not_in_manifest");
    await expect(fonte.call("confirm_document", { id: "x" })).rejects.toMatchObject({
      code: "not_in_manifest",
    });
    await expect(fonte.call("add_note", {})).rejects.toMatchObject({ code: "not_in_manifest" });
    await expect(fonte.fetch("upload_document", {})).rejects.toMatchObject({
      code: "not_in_manifest",
    });
    expect(mcp.watchTool).not.toHaveBeenCalled();
    expect(mcp.callTool).not.toHaveBeenCalled();
  });

  it("escrita: set_today_metrics por callTool e invalida o get_today", async () => {
    const mcp = mcpFalso({
      respostas: { set_today_metrics: { changed: true, metrics: [], summary_pt: "ok" } },
    });
    const fonte = new FonteMcp(mcp, { hoje: "2026-12-15" });
    const r = await fonte.call("set_today_metrics", {
      metrics: ["hrv", "passos", "fc_repouso", "sono_duracao"],
    });
    expect(r.summary_pt).toBe("ok");
    expect(mcp.chamadas[0]).toMatchObject({ servidor: "Health Hub", tool: "set_today_metrics" });
    expect(mcp.invalidacoes).toEqual([["Health Hub", "get_today"]]);
  });

  it("falha de escrita não se repete sozinha", async () => {
    const mcp = mcpFalso({
      respostas: { set_today_metrics: { code: "server_unavailable", retryable: true } },
    });
    const fonte = new FonteMcp(mcp, { hoje: "2026-12-15" });
    await expect(fonte.call("set_today_metrics", { metrics: [] })).rejects.toMatchObject({
      categoria: "transitorio",
    });
    expect(mcp.callTool).toHaveBeenCalledTimes(1);
  });

  describe("upload_document", () => {
    const ficheiro = (tamanho, nome = "a.pdf", tipo = "application/pdf") => ({
      name: nome,
      type: tipo,
      size: tamanho,
    });

    it("com fileArgs: content_base64 leva { $file } (até 16 MiB)", async () => {
      const mcp = mcpFalso({
        fileArgs: true,
        respostas: {
          upload_document: {
            document_id: "d",
            status: "unread",
            duplicate: false,
            confirmation_pt: "Guardado.",
          },
        },
      });
      const fonte = new FonteMcp(mcp, { hoje: "2026-12-15" });
      const f = ficheiro(15 * 1024 * 1024);
      const r = await fonte.upload(f);
      expect(r.confirmation_pt).toBe("Guardado.");
      expect(mcp.chamadas[0].entrada).toEqual({
        filename: "a.pdf",
        mime_type: "application/pdf",
        content_base64: { $file: { data: f, name: "a.pdf", type: "application/pdf" } },
      });
      expect(mcp.invalidacoes).toContainEqual(["Health Hub", "list_documents"]);
    });

    it("exatamente 16 MiB passa; mais do que isso nem sai do ecrã", async () => {
      const mcp = mcpFalso({ fileArgs: true });
      const fonte = new FonteMcp(mcp, { hoje: "2026-12-15" });
      await fonte.upload(ficheiro(16 * 1024 * 1024));
      await expect(fonte.upload(ficheiro(16 * 1024 * 1024 + 1))).rejects.toThrow(
        /Atalho «Guardar no Health Hub»/,
      );
      expect(mcp.callTool).toHaveBeenCalledTimes(1);
    });

    it("sem fileArgs: base64 inline até 1 MiB, acima manda usar o Atalho", async () => {
      const mcp = mcpFalso({ fileArgs: false });
      const fonte = new FonteMcp(mcp, { hoje: "2026-12-15" });
      const pequeno = new File([new Uint8Array([1, 2, 3, 4, 5])], "a.png", { type: "image/png" });
      await fonte.upload(pequeno);
      expect(mcp.chamadas[0].entrada).toEqual({
        filename: "a.png",
        mime_type: "image/png",
        content_base64: "AQIDBAU=",
      });
      await expect(fonte.upload(ficheiro(2 * 1024 * 1024))).rejects.toThrow(/Atalho/);
      expect(mcp.callTool).toHaveBeenCalledTimes(1);
    });

    it("listTools a falhar conta como sem fileArgs", async () => {
      const mcp = mcpFalso();
      mcp.listTools = vi.fn(async () => {
        throw new Error("x");
      });
      expect(await new FonteMcp(mcp, { hoje: "2026-12-15" }).suportaFicheiros()).toBe(false);
    });

    it("sem tipo no ficheiro, deduz-se pela extensão", async () => {
      const mcp = mcpFalso({ fileArgs: true });
      await new FonteMcp(mcp, { hoje: "2026-12-15" }).upload(ficheiro(10, "IMG_2.HEIC", ""));
      expect(mcp.chamadas[0].entrada.mime_type).toBe("image/heic");
    });
  });
});

describe("obterMcp", () => {
  it("devolve o namespace ou null", async () => {
    const mcp = {};
    expect(await obterMcp({ claude: { use: async () => mcp } })).toBe(mcp);
    expect(await obterMcp({ claude: { use: async () => null } })).toBeNull();
    expect(await obterMcp({})).toBeNull();
    expect(
      await obterMcp({
        claude: {
          use: async () => {
            throw new Error("x");
          },
        },
      }),
    ).toBeNull();
  });
});
