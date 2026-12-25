// Nível: unidade (definições e opções) e integração com o sistema de ficheiros (escrita).
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { texto } from "../../src/shortcuts/actions.js";
import { escreverAtalhos, lerOpcoes } from "../../src/shortcuts/build.js";
import { criarAtalhos, FORMATO_LOTE, type Atalho } from "../../src/shortcuts/definitions.js";
import { toPlistXml } from "../../src/shortcuts/plist.js";

const URL_API = "https://api.exemplo.pt";
const staging = { ambiente: "staging", url: URL_API, lembretes: false } as const;

interface Acao {
  WFWorkflowActionIdentifier: string;
  WFWorkflowActionParameters: Record<string, unknown>;
}
const acoes = (a: Atalho): Acao[] => a.plist["WFWorkflowActions"] as unknown as Acao[];
const obter = (lista: Atalho[], nome: string): Atalho => {
  const a = lista.find((x) => x.nome === nome);
  if (!a) throw new Error(`falta o atalho ${nome}`);
  return a;
};
interface Item {
  WFItemType: number;
  WFKey: { Value: { string: string } };
  WFValue: { Value: { string?: string } };
}
/** Os campos de um corpo ou dos cabeçalhos, como { chave: texto }; um ficheiro aparece como "<ficheiro>". */
function campos(a: Atalho, caminho: string, parametro: string): Array<Record<string, string>> {
  return acoes(a)
    .map((x) => x.WFWorkflowActionParameters)
    .filter((p) => (p["WFURL"] as { Value: { string: string } })?.Value.string.includes(caminho))
    .map((p) => {
      const dic = p[parametro] as { Value: { WFDictionaryFieldValueItems: Item[] } };
      return Object.fromEntries(
        dic.Value.WFDictionaryFieldValueItems.map((i) => [
          i.WFKey.Value.string,
          i.WFItemType === 5 ? "<ficheiro>" : (i.WFValue.Value.string ?? ""),
        ]),
      );
    });
}
function pedidos(a: Atalho): Array<{ metodo: unknown; url: string; json: string }> {
  return acoes(a)
    .filter((x) => x.WFWorkflowActionIdentifier.endsWith(".downloadurl"))
    .map(({ WFWorkflowActionParameters: p }) => ({
      metodo: p["WFHTTPMethod"],
      url: (p["WFURL"] as { Value: { string: string } }).Value.string,
      json: JSON.stringify(p),
    }));
}

describe("Atalhos gerados", () => {
  it("staging e produção têm nomes diferentes, para não se confundirem no iPhone", () => {
    const nomes = (ambiente: "staging" | "production") =>
      criarAtalhos({ ...staging, ambiente }).map((a) => a.nome);
    expect(nomes("production")).toEqual([
      "Teste Health Hub",
      "Suplementos agora",
      "Suplementos",
      "Guardar no Health Hub",
    ]);
    expect(nomes("staging")).toEqual(nomes("production").map((n) => `${n} (teste)`));
  });

  it.each(criarAtalhos(staging))("$nome: pede o token ao instalar e não o traz", (a) => {
    const [pergunta] = a.plist["WFWorkflowImportQuestions"] as Array<Record<string, unknown>>;
    const alvo = acoes(a)[pergunta?.["ActionIndex"] as number];
    expect(alvo?.WFWorkflowActionIdentifier).toBe("is.workflow.actions.gettext");
    expect(alvo?.WFWorkflowActionParameters[pergunta?.["ParameterKey"] as string]).toBe("");
    // Todos os pedidos usam esse texto como token.
    const uuid = alvo?.WFWorkflowActionParameters["UUID"] as string;
    expect(pedidos(a).length).toBeGreaterThan(0);
    for (const p of pedidos(a)) {
      expect(p.json).toContain('"string":"Bearer \uFFFC"');
      expect(p.json).toContain(uuid);
    }
  });

  it.each(criarAtalhos(staging))("$nome: só usa resultados de ações anteriores", (a) => {
    const vistos = new Set<string>();
    for (const x of acoes(a)) {
      const usados = JSON.stringify(x).matchAll(/"OutputUUID":"([^"]+)"/g);
      for (const [, uuid] of usados) expect(vistos).toContain(uuid);
      const uuid = x.WFWorkflowActionParameters["UUID"];
      if (typeof uuid === "string") {
        expect(vistos).not.toContain(uuid);
        vistos.add(uuid);
      }
    }
  });

  it.each([
    ["Suplementos (teste)", "auto"],
    ["Suplementos agora (teste)", "manual"],
  ])("%s: pergunta com source=%s e grava a resposta escolhida no menu", (nome, origem) => {
    const a = obter(criarAtalhos(staging), nome);
    const [due, tomei] = pedidos(a);
    expect(due).toMatchObject({ metodo: "GET", url: `${URL_API}/v1/due?source=${origem}` });
    expect(tomei).toMatchObject({ metodo: "POST", url: `${URL_API}/v1/intake` });
    expect(campos(a, "/v1/intake", "WFJSONValues")).toEqual([
      { prompt_id: "\uFFFC", answer: "taken" },
      { prompt_id: "\uFFFC", answer: "not_taken" },
    ]);
    expect(campos(a, "/v1/due", "WFHTTPHeaders")).toEqual([
      {
        Authorization: "Bearer \uFFFC",
        "X-Device-Time": "\uFFFC",
        "X-Shortcut-Version": "2",
      },
    ]);
    const ramos = acoes(a).flatMap((x) => x.WFWorkflowActionParameters["WFMenuItemTitle"] ?? []);
    expect(ramos).toEqual(["Tomei", "Não tomei"]);
  });

  it("o automático só fala antes dos avisos se houver erro; o manual responde sempre", () => {
    const antesDoCiclo = (nome: string): string[] => {
      const lista = acoes(obter(criarAtalhos(staging), nome));
      const ids = lista.map((x) =>
        x.WFWorkflowActionIdentifier.replace("is.workflow.actions.", ""),
      );
      return ids
        .slice(0, ids.indexOf("repeat.each"))
        .filter((id) => id === "notification" || id === "conditional");
    };
    expect(antesDoCiclo("Suplementos (teste)")).toEqual([
      "conditional",
      "notification",
      "conditional",
    ]);
    expect(antesDoCiclo("Suplementos agora (teste)")).toEqual(["notification"]);
  });

  it.each(criarAtalhos(staging))("$nome: mostra a mensagem de erro do servidor", (a) => {
    const chaves = acoes(a).map((x) => x.WFWorkflowActionParameters["WFDictionaryKey"]);
    expect(chaves).toContain("error.message");
  });

  it("Guardar aparece na partilha para PDF e imagens e envia cada um como ficheiro", () => {
    const a = obter(criarAtalhos(staging), "Guardar no Health Hub (teste)");
    expect(a.plist["WFWorkflowTypes"]).toEqual(["ActionExtension"]);
    expect(a.plist["WFWorkflowInputContentItemClasses"]).toEqual([
      "WFImageContentItem",
      "WFPDFContentItem",
    ]);
    const [envio] = pedidos(a);
    expect(envio).toMatchObject({ metodo: "POST", url: `${URL_API}/v1/documents` });
    expect(campos(a, "/v1/documents", "WFFormValues")).toEqual([
      { file: "<ficheiro>", batch_id: "\uFFFC" },
    ]);
    // O lote cria-se uma vez, antes do ciclo: todas as fotografias levam o mesmo.
    const lista = acoes(a);
    const lote = lista.findIndex(
      (x) => x.WFWorkflowActionParameters["WFDateFormat"] === FORMATO_LOTE,
    );
    const ciclo = lista.findIndex((x) => x.WFWorkflowActionIdentifier.endsWith("repeat.each"));
    expect(lote).toBeGreaterThan(-1);
    expect(lote).toBeLessThan(ciclo);
    expect(envio?.json).toContain('"VariableName":"Repeat Item"');
  });

  it("o identificador do lote é um UUID aceite pelo servidor", () => {
    const exemplo = FORMATO_LOTE.replace("yyyyMMdd", "20261222")
      .replace("mmss", "0759")
      .replace("SSS", "042")
      .replace("AAAAAAAA", "43679042");
    expect(z.uuid().safeParse(exemplo).success).toBe(true);
  });

  it("os lembretes (07:00 a 23:00) só entram no Suplementos e só a pedido", () => {
    const comGatilhos = (lembretes: boolean) =>
      criarAtalhos({ ...staging, lembretes }).filter((a) => a.plist["WFWorkflowTriggers"]);
    expect(comGatilhos(false)).toEqual([]);
    const [a, ...outros] = comGatilhos(true);
    expect(outros).toEqual([]);
    expect(a?.nome).toBe("Suplementos (teste)");
    const horas = JSON.stringify(a?.plist["WFWorkflowTriggers"]).matchAll(/"hour":(\d+)/g);
    expect([...horas].map((m) => Number(m[1]))).toEqual([
      7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23,
    ]);
  });
});

describe("formato do ficheiro", () => {
  it("marca a posição das variáveis no texto", () => {
    const ref = { Type: "CurrentDate" };
    expect(texto("é ", ref, "-", ref).Value).toEqual({
      string: "é \uFFFC-\uFFFC",
      attachmentsByRange: { "{2, 1}": ref, "{4, 1}": ref },
    });
  });

  it("escreve os tipos do plist e escapa o XML", () => {
    expect(toPlistXml({ "a&b": ["<x>", 5, true, false] })).toContain(
      "<dict><key>a&amp;b</key><array><string>&lt;x&gt;</string><integer>5</integer><true/><false/></array></dict>",
    );
  });
});

describe("shortcuts:build", () => {
  it("lê as opções", () => {
    expect(lerOpcoes(["--env", "production", "--url", `${URL_API}/`, "--reminders"])).toEqual({
      ambiente: "production",
      url: URL_API,
      lembretes: true,
    });
  });

  it.each([
    [["--url", URL_API], /--env/],
    [["--env", "teste", "--url", URL_API], /--env/],
    [["--env", "staging"], /--url/],
    [["--env", "staging", "--url", "http://api.exemplo.pt"], /--url/],
    [["--env", "staging", "--url", `${URL_API}/mcp`], /--url/],
    [["--env", "staging", "--url", URL_API, "--token", "x"], /Opções aceites/],
  ])("recusa %j", (args, erro) => {
    expect(() => lerOpcoes(args)).toThrow(erro);
  });

  it("escreve os quatro atalhos e o script do Mac com fins de linha de Unix", async () => {
    const dir = await mkdtemp(join(tmpdir(), "hh-atalhos-"));
    try {
      const ficheiros = await escreverAtalhos(dir, staging);
      expect(ficheiros.map((f) => basename(f))).toEqual([
        "Teste Health Hub (teste).shortcut",
        "Suplementos agora (teste).shortcut",
        "Suplementos (teste).shortcut",
        "Guardar no Health Hub (teste).shortcut",
        "instalar-no-mac.sh",
      ]);
      expect(await readFile(ficheiros[0] as string, "utf8")).toMatch(/^<\?xml/);
      expect(await readFile(ficheiros[4] as string, "utf8")).not.toContain("\r");
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
