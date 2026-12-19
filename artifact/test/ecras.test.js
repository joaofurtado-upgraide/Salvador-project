import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
// Todos os ecrãs renderizam só com a FonteDemo (sem conector), em jsdom, com um duplo para o Chart.js.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { criarApp } from "../src/app.js";
import { datasetKey } from "../src/core/canonico.js";
import { diaLongo, hojeLocal } from "../src/core/datas.js";
import { FonteDemo } from "../src/fonte/fonte-demo.js";
import { armazemFalso, dataset, graficosFalsos, tick } from "./ajudas.js";

const ds = dataset();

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

async function abrir(hash, opcoes = {}) {
  window.location.hash = hash;
  await tick(5); // deixa passar o hashchange antes de existir a app
  const graficos = opcoes.graficos ?? graficosFalsos();
  const armazem = opcoes.armazem ?? armazemFalso();
  const app = criarApp({
    raiz,
    janela: window,
    dataset: opcoes.dataset ?? ds,
    graficos,
    conectar: opcoes.conectar ?? (async () => null),
    armazem,
  });
  apps.push(app);
  await app.iniciar();
  await tick(5);
  return { app, graficos, armazem };
}

const texto = () => raiz.textContent.replace(/\s+/g, " ");

describe("casca", () => {
  it("mostra sempre a etiqueta Demo quando a fonte é a demo, e o aviso de sem conector", async () => {
    await abrir("#hoje");
    const etiqueta = raiz.querySelector(".etiqueta-demo");
    expect(etiqueta.hidden).toBe(false);
    expect(etiqueta.textContent).toBe("Demo");
    expect(texto()).toContain("Sem ligação ao conector Health Hub");
  });

  it("5 separadores; o do ecrã atual fica marcado; alvos são links com hash simples", async () => {
    await abrir("#analises");
    const links = [...raiz.querySelectorAll(".separadores a")];
    expect(links.map((a) => a.getAttribute("href"))).toEqual([
      "#hoje",
      "#metrica-hrv",
      "#analises",
      "#suplementos",
      "#documentos",
    ]);
    expect(links.find((a) => a.getAttribute("aria-current") === "page").textContent).toBe(
      "Análises",
    );
  });

  it("só guarda o ecrã e o período no armazenamento", async () => {
    const { armazem } = await abrir("#documentos");
    expect([...armazem.dados.keys()]).toEqual(["hh.ecra"]);
    expect(armazem.dados.get("hh.ecra")).toBe("documentos");
  });

  it("sem hash, abre no último ecrã guardado", async () => {
    const armazem = armazemFalso();
    armazem.setItem("hh.ecra", "suplementos");
    await abrir("", { armazem });
    expect(texto()).toContain("Tomas da semana");
  });
});

describe("Hoje", () => {
  it("data de hoje, 4 cartões com variação % e ligação à métrica", async () => {
    await abrir("#hoje");
    expect(texto()).toContain(diaLongo(hojeLocal()));
    const cartoes = [...raiz.querySelectorAll(".cartao")];
    expect(cartoes).toHaveLength(4);
    expect(cartoes.map((c) => c.getAttribute("href"))).toEqual([
      "#metrica-whoop_recovery",
      "#metrica-sono_duracao",
      "#metrica-hrv",
      "#metrica-fc_repouso",
    ]);
    expect(cartoes[0].textContent).toContain("Recovery (Whoop)");
    expect(cartoes[0].textContent).toContain("64");
    expect(cartoes[0].textContent).toContain("11,3");
    expect(cartoes[0].querySelector(".variacao-baixo")).not.toBeNull();
    expect(cartoes[1].textContent).toContain("7\u00a0h\u00a012\u00a0min");
  });

  describe("aviso de tarefas automáticas paradas", () => {
    const aviso = () => raiz.querySelector(".aviso[role='alert']");
    const comEstado = (stale) => {
      const copia = structuredClone(ds);
      copia.responses[datasetKey("get_status", {})] = {
        jobs_heartbeat: { last_seen_at: "2026-12-14T10:00:00.000Z", stale },
      };
      return copia;
    };

    it("mostra o aviso quando o jobs está parado", async () => {
      await abrir("#hoje", { dataset: comEstado(true) });
      expect(aviso().hidden).toBe(false);
      expect(aviso().textContent).toContain("tarefas automáticas");
    });

    it("não mostra nada quando o jobs está vivo", async () => {
      await abrir("#hoje", { dataset: comEstado(false) });
      expect(aviso().hidden).toBe(true);
    });

    it("sem resposta do get_status (demo), o ecrã Hoje não é afetado", async () => {
      await abrir("#hoje");
      expect(aviso().hidden).toBe(true);
      expect(raiz.querySelectorAll(".cartao")).toHaveLength(4);
    });
  });

  it("a demo mostra a frase do dia, com a data e a marca de interpretação da AI", async () => {
    await abrir("#hoje");
    expect(texto()).toContain("A HRV desceu três dias seguidos");
    expect(texto()).toContain("Frase do dia · hoje");
    expect(texto()).toContain("Interpretação da AI");
  });

  it("sem frase ainda, diz-o", async () => {
    const copia = structuredClone(ds);
    copia.responses["get_today|{}"].insight = {
      status: "none",
      requested_day: "2026-12-14",
      day: null,
      sentence: null,
      per_metric: null,
      generated_at: null,
      model: null,
      source: "derivados",
    };
    await abrir("#hoje", { dataset: copia });
    expect(texto()).toContain("Ainda não há frase do dia.");
  });

  it("frase pendente e valor de outro dia aparecem com a data", async () => {
    const copia = structuredClone(ds);
    const hoje = copia.responses["get_today|{}"];
    hoje.insight = {
      ...hoje.insight,
      status: "pending",
      day: "2026-12-13",
      sentence: "Ontem a HRV foi estável.",
      source: "derivados",
    };
    hoje.cards[2].value_day = "2026-12-13";
    await abrir("#hoje", { dataset: copia });
    expect(texto()).toContain("Ontem a HRV foi estável.");
    expect(texto()).toContain("Frase de ontem");
    expect(raiz.querySelectorAll(".cartao")[2].textContent).toContain("Valor de ontem");
  });

  it("cartão de desvio (variation_pct nulo) mostra a diferença absoluta", async () => {
    const copia = structuredClone(ds);
    const hoje = copia.responses["get_today|{}"];
    hoje.cards[0] = {
      ...hoje.cards[0],
      key: "temperatura_desvio",
      name: "Desvio da temperatura",
      unit: "°C face ao normal",
      value: 0.2,
      avg_30d: 0.08,
      variation_pct: null,
      delta: 0.12,
    };
    await abrir("#hoje", { dataset: copia });
    const c = raiz.querySelectorAll(".cartao")[0].textContent;
    expect(c).toContain("+0,12");
    expect(c).toContain("face à média de 30 dias");
    expect(c).not.toContain("sem comparação");
  });

  it("na demo não se gravam métricas", async () => {
    await abrir("#hoje");
    [...raiz.querySelectorAll("button")]
      .find((b) => b.textContent === "Escolher as métricas")
      .click();
    await tick(5);
    expect(texto()).toContain("Na demonstração não se grava");
    expect(
      [...raiz.querySelectorAll("button")].find((b) => b.textContent === "Guardar").disabled,
    ).toBe(true);
  });

  it("valores do conector nunca viram markup", async () => {
    const copia = structuredClone(ds);
    copia.responses["get_today|{}"].cards[0].name = '<img src=x onerror="alert(1)">';
    await abrir("#hoje", { dataset: copia });
    expect(raiz.querySelector("img")).toBeNull();
    expect(texto()).toContain("<img src=x");
  });
});

describe("Demo sempre visível", () => {
  it("a etiqueta Demo está dentro do cabeçalho fixo (sticky)", async () => {
    await abrir("#hoje");
    const topo = raiz.querySelector(".etiqueta-demo").closest(".topo");
    expect(topo).not.toBeNull();
    const css = readFileSync(
      resolve(dirname(fileURLToPath(import.meta.url)), "../src/estilos.css"),
      "utf8",
    );
    const regra = /\.topo\s*\{[^}]*\}/.exec(css)[0];
    expect(regra).toMatch(/position:\s*sticky/);
    expect(regra).toMatch(/top:\s*0/);
    expect(regra).toMatch(/safe-area-inset-top/);
  });
});

describe("Métrica", () => {
  it("mostra a frase própria da métrica", async () => {
    await abrir("#metrica-hrv");
    expect(texto()).toContain("três descidas seguidas desde a mudança do magnésio");
  });

  it("HRV em 30 dias: gráfico com a linha de 'Magnésio: noite → almoço'", async () => {
    const { graficos } = await abrir("#metrica-hrv");
    expect(graficos.configs).toHaveLength(1);
    const anot = Object.values(graficos.configs[0].options.plugins.annotation.annotations);
    expect(anot.map((a) => a.label.content)).toContain("Magnésio: noite → almoço");
    expect(texto()).toContain("Mudanças de suplementos no período");
    expect(texto()).toContain("Magnésio: noite → almoço");
    expect(texto()).toContain("Média do período");
  });

  it("períodos: 7 dias e 1 ano (agregado por semana); o período fica guardado", async () => {
    const { graficos, armazem } = await abrir("#metrica-hrv");
    const botao = (t) => [...raiz.querySelectorAll(".segmento")].find((b) => b.textContent === t);
    botao("7 dias").click();
    await tick(5);
    expect(graficos.configs.at(-1).data.labels).toHaveLength(7);
    botao("1 ano").click();
    await tick(5);
    expect(graficos.configs.at(-1).data.labels[0]).toMatch(/^sem\. de /);
    expect(texto()).toContain("Valores agregados por semana");
    expect(armazem.dados.get("hh.periodo")).toBe("1a");
    expect(botao("1 ano").getAttribute("aria-pressed")).toBe("true");
  });

  it("o gráfico antigo é destruído ao mudar de período e ao sair do ecrã", async () => {
    const { graficos } = await abrir("#metrica-hrv");
    [...raiz.querySelectorAll(".segmento")].find((b) => b.textContent === "7 dias").click();
    await tick(5);
    expect(graficos.destruidos).toBe(1);
    window.location.hash = "#hoje";
    window.dispatchEvent(new HashChangeEvent("hashchange"));
    await tick(5);
    expect(graficos.destruidos).toBe(2);
  });

  it("cada uma das 8 métricas tem resposta na demo", async () => {
    for (const chave of [
      "whoop_recovery",
      "oura_readiness",
      "sono_duracao",
      "sono_eficiencia",
      "hrv",
      "fc_repouso",
      "passos",
      "temperatura_desvio",
    ]) {
      document.body.innerHTML = '<div id="app"></div>';
      raiz = document.getElementById("app");
      await abrir(`#metrica-${chave}`);
      expect(raiz.querySelector(".estado-erro"), chave).toBeNull();
      expect(raiz.querySelector(".grafico"), chave).not.toBeNull();
    }
  });

  it("sem Chart.js (CDN em baixo) mostra a tabela em vez do gráfico", async () => {
    await abrir("#metrica-hrv", { graficos: graficosFalsos({ disponivel: false }) });
    expect(texto()).toContain("O gráfico não está disponível");
    expect(raiz.querySelector("details table")).not.toBeNull();
  });
});

describe("Análises", () => {
  it("33 marcadores, os 2 fora da referência primeiro, cor só pela referência", async () => {
    await abrir("#analises");
    const linhas = [...raiz.querySelectorAll(".marcador")];
    expect(linhas).toHaveLength(33);
    expect(texto()).toContain("33 marcadores, 2 fora da referência do laboratório");
    expect(linhas[0].className).toContain("ref-alto");
    expect(linhas[0].textContent).toContain("Ácido úrico");
    expect(linhas[0].textContent).toContain("Acima da referência");
    expect(linhas[0].textContent).toContain("7,6");
    expect(linhas[0].textContent).toContain("Referência");
    expect(linhas.filter((l) => /ref-(alto|baixo)/.test(l.className))).toHaveLength(2);
    expect(texto()).toContain("Não há valores ideais definidos");
  });

  it("na demonstração, o botão Dossiê explica que não se gera nada", async () => {
    await abrir("#analises");
    [...raiz.querySelectorAll("button")].find((b) => b.textContent === "Dossiê").click();
    await tick(10);
    expect(texto()).toContain("Na demonstração não se grava nada");
  });

  it("evolução face à colheita anterior", async () => {
    await abrir("#analises");
    expect(raiz.querySelector(".marcador").textContent).toMatch(/\+40,7\u00a0?%|\+40,7 %/);
  });

  it("filtro 'fora da referência'", async () => {
    await abrir("#analises");
    [...raiz.querySelectorAll(".segmento")]
      .find((b) => b.textContent === "Fora da referência")
      .click();
    expect(raiz.querySelectorAll(".marcador")).toHaveLength(2);
  });

  it("tocar num marcador mostra o histórico e o gráfico com a referência", async () => {
    const { graficos } = await abrir("#analises");
    raiz.querySelector(".linha-marcador").click();
    expect(raiz.querySelector(".detalhe-marcador table")).not.toBeNull();
    expect(raiz.querySelectorAll(".detalhe-marcador tbody tr")).toHaveLength(2);
    expect(graficos.configs).toHaveLength(1);
    expect(graficos.configs[0].options.plugins.annotation.annotations.referencia).toMatchObject({
      type: "box",
      yMin: 3.5,
      yMax: 7.2,
    });
  });
});

describe("Suplementos", () => {
  it("por bloco, com o estado de hoje", async () => {
    await abrir("#suplementos");
    const blocos = [...raiz.querySelectorAll(".bloco-suplementos h3")].map((h) => h.textContent);
    expect(blocos.map((t) => t.split(" ")[0])).toEqual(["Manhã", "Almoço", "Jantar"]);
    expect(texto()).toContain("Coenzima Q10");
    expect(raiz.querySelector('[aria-label="Tomou"]')).not.toBeNull();
    expect(raiz.querySelector('[aria-label="Não tomou"]')).not.toBeNull();
  });

  it("tomas da semana em grelha e adesão", async () => {
    await abrir("#suplementos");
    expect(texto()).toContain("Adesão: 85,5 % (47 de 55 tomas esperadas)");
    const tabela = raiz.querySelector("table.grelha");
    expect(tabela.querySelectorAll("thead th")).toHaveLength(8);
  });

  it("histórico de mudanças, a mais recente primeiro", async () => {
    await abrir("#suplementos");
    const itens = [...raiz.querySelectorAll(".lista-eventos li")].map((li) => li.textContent);
    expect(itens).toHaveLength(10);
    expect(itens[0]).toContain("Magnésio: noite → almoço");
  });
});

describe("Documentos", () => {
  it("lista com estado, tipo e marcadores", async () => {
    await abrir("#documentos");
    const docs = [...raiz.querySelectorAll(".documento")];
    expect(docs).toHaveLength(5);
    expect(texto()).toContain("Confirmado");
    expect(texto()).toContain("32 marcadores, 2 fora da referência");
    expect(docs.some((d) => d.textContent.includes("Nota"))).toBe(true);
  });

  it("abrir o original usa get_document_link; sem ficheiro mostra a mensagem do servidor", async () => {
    await abrir("#documentos");
    const analise = [...raiz.querySelectorAll(".linha-documento")].find((b) =>
      b.textContent.includes("analises-2026-11-30"),
    );
    analise.click();
    await tick(5);
    expect(texto()).toContain("Na demonstração não há ficheiros originais.");
  });

  it("o botão + existe, com alvo grande, e na demo não envia", async () => {
    await abrir("#documentos");
    const mais = raiz.querySelector(".botao-mais");
    expect(mais.textContent).toContain("Adicionar");
    const entrada = raiz.querySelector('input[type="file"]');
    const f = new File([new Uint8Array([1, 2, 3])], "a.pdf", { type: "application/pdf" });
    Object.defineProperty(entrada, "files", { value: [f], configurable: true });
    entrada.dispatchEvent(new Event("change"));
    expect(texto()).toContain("Enviar «a.pdf» (3 B)?");
    [...raiz.querySelectorAll("button")].find((b) => b.textContent === "Enviar").click();
    await tick(10);
    expect(texto()).toContain("Na demonstração não se grava nada");
  });

  it("ficheiro acima de 16 MiB: mensagem do Atalho, sem enviar", async () => {
    await abrir("#documentos");
    const entrada = raiz.querySelector('input[type="file"]');
    const grande = { name: "scan.pdf", type: "application/pdf", size: 17 * 1024 * 1024 };
    Object.defineProperty(entrada, "files", { value: [grande], configurable: true });
    entrada.dispatchEvent(new Event("change"));
    await tick(5);
    expect(texto()).toContain("Atalho «Guardar no Health Hub»");
  });

  it("Cancelar não envia nada", async () => {
    await abrir("#documentos");
    const entrada = raiz.querySelector("input[type=file]");
    const f = new File([new Uint8Array([1])], "b.pdf", { type: "application/pdf" });
    Object.defineProperty(entrada, "files", { value: [f], configurable: true });
    entrada.dispatchEvent(new Event("change"));
    [...raiz.querySelectorAll("button")].find((b) => b.textContent === "Cancelar").click();
    expect(texto()).toContain("Envio cancelado.");
  });

  it("nunca há botão de confirmar", async () => {
    await abrir("#documentos");
    expect(texto().toLowerCase()).not.toContain("confirmar documento");
    expect(
      [...raiz.querySelectorAll("button")].some((b) => /^confirmar/i.test(b.textContent)),
    ).toBe(false);
  });
});

describe("só pede ao servidor chamadas que a demo conhece", () => {
  it("todos os ecrãs, incluindo interações, sem nenhum erro de 'sem resposta'", async () => {
    const pedidos = [];
    const original = FonteDemo.prototype.watch;
    const espiao = vi
      .spyOn(FonteDemo.prototype, "watch")
      .mockImplementation(function (tool, args, handler) {
        pedidos.push(datasetKey(tool, args));
        return original.call(this, tool, args, handler);
      });
    for (const hash of ["#hoje", "#metrica-hrv", "#analises", "#suplementos", "#documentos"]) {
      document.body.innerHTML = '<div id="app"></div>';
      raiz = document.getElementById("app");
      await abrir(hash);
      expect(raiz.querySelector(".estado-erro"), hash).toBeNull();
    }
    for (const periodo of ["7 dias", "1 ano"]) {
      document.body.innerHTML = '<div id="app"></div>';
      raiz = document.getElementById("app");
      await abrir("#metrica-sono_duracao");
      [...raiz.querySelectorAll(".segmento")].find((b) => b.textContent === periodo).click();
      await tick(5);
      expect(raiz.querySelector(".estado-erro")).toBeNull();
    }
    espiao.mockRestore();
    expect(pedidos.length).toBeGreaterThan(10);
    for (const p of pedidos) expect(ds.responses, p).toHaveProperty([p]);
  });
});
