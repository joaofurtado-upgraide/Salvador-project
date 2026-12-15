// Casca do artefacto: cabeçalho, avisos, separadores e navegação por hash. Desenha logo com a
// demo e, quando a plataforma entrega o conector, passa para a FonteMcp.
import { horaLocal, hojeLocal, somarDias } from "./core/datas.js";
import { METRICAS, metricaPorChave } from "./core/metricas.js";
import { criarPreferencias } from "./core/preferencias.js";
import { ECRAS, hashDe, lerRota } from "./core/rotas.js";
import { FonteDemo } from "./fonte/fonte-demo.js";
import { FonteMcp, obterMcp } from "./fonte/fonte-mcp.js";
import { montarAnalises } from "./ecras/analises.js";
import { montarDocumentos } from "./ecras/documentos.js";
import { montarHoje } from "./ecras/hoje.js";
import { montarMetrica } from "./ecras/metrica.js";
import { montarSuplementos } from "./ecras/suplementos.js";
import { criarLimpeza, h, limpar, anexar } from "./ui/dom.js";

const MONTAR = {
  hoje: (raiz, ctx) => montarHoje(raiz, ctx),
  metrica: (raiz, ctx, rota) => montarMetrica(raiz, ctx, rota.metrica),
  analises: (raiz, ctx) => montarAnalises(raiz, ctx),
  suplementos: (raiz, ctx) => montarSuplementos(raiz, ctx),
  documentos: (raiz, ctx) => montarDocumentos(raiz, ctx),
};

/**
 * @param opcoes `raiz` (elemento), `janela`, `dataset` (dataset.json), `graficos` (ui/graficos.js),
 *   `conectar(janela)` (omissão: obterMcp), `armazem` (omissão: localStorage, pode faltar).
 */
export function criarApp({
  raiz,
  janela,
  dataset,
  graficos,
  conectar = obterMcp,
  armazem,
  avisoInicial = "",
}) {
  const hoje = hojeLocal();
  let guardado = armazem;
  if (guardado === undefined) {
    try {
      guardado = janela.localStorage;
    } catch {
      guardado = null;
    }
  }
  const prefs = criarPreferencias(guardado);

  let fonte = new FonteDemo(dataset, { hoje });
  let avisoFonte = avisoInicial;
  let limpeza = criarLimpeza();

  const etiquetaDemo = h("span", { class: "etiqueta-demo", hidden: true }, "Demo");
  const frescura = h("span", { class: "frescura" });
  const avisos = h("div", { class: "avisos", role: "status" });
  const conteudo = h("main", { id: "conteudo", tabindex: "-1" });
  const separadores = h(
    "nav",
    { class: "separadores", "aria-label": "Ecrãs" },
    ECRAS.map((e) =>
      h("a", { class: "separador", href: hashDe(e.id), "data-ecra": e.id }, e.rotulo),
    ),
  );
  limpar(raiz).append(
    h(
      "div",
      { class: "app" },
      h("header", { class: "topo" }, h("h1", null, "Health Hub"), etiquetaDemo, frescura),
      avisos,
      conteudo,
      separadores,
    ),
  );

  function usarDemo(mensagem) {
    if (fonte.kind === "demo") return;
    fonte = new FonteDemo(dataset, { hoje });
    avisoFonte = mensagem;
    desenhar();
  }

  function pintarAvisos() {
    limpar(avisos);
    if (avisoFonte) anexar(avisos, h("p", { class: "aviso" }, avisoFonte));
  }

  function rotaAtual() {
    return lerRota(janela.location.hash) ?? { ecra: prefs.ecra() };
  }

  function desenhar() {
    limpeza.correr();
    limpeza = criarLimpeza();
    const rota = rotaAtual();
    if (rota.ecra === "metrica" && !rota.metrica) rota.metrica = "hrv";
    prefs.gravarEcra(rota.ecra);
    const demo = fonte.kind === "demo";
    etiquetaDemo.hidden = !demo;
    frescura.textContent = "";
    pintarAvisos();
    for (const a of separadores.querySelectorAll("a")) {
      if (a.dataset.ecra === rota.ecra) a.setAttribute("aria-current", "page");
      else a.removeAttribute("aria-current");
    }
    // A lista de métricas vem do servidor (list_metrics); a demo e os erros usam o catálogo fixo.
    let lista = METRICAS;
    const ouvintes = [];
    const ctx = {
      source: fonte,
      metricas: () => lista,
      aoMudarMetricas: (fn) => ouvintes.push(fn),
      demo,
      hoje: fonte.today(),
      dia: (d) => (d ? somarDias(d, fonte.shiftDays()) : d),
      graficos,
      prefs,
      aoSair: (fn) => limpeza.add(fn),
      aoPerderConector: usarDemo,
      atualizadoEm: (ms) => {
        frescura.textContent = `Atualizado às ${horaLocal(ms)}`;
      },
    };
    if (!demo) {
      limpeza.add(
        fonte.watch("list_metrics", {}, (ev) => {
          if (ev.type !== "data" || !Array.isArray(ev.data?.metrics)) return;
          lista = ev.data.metrics.map((x) => ({
            key: x.key,
            curto: metricaPorChave(x.key)?.curto ?? x.name,
            nome: x.name,
            unit: x.unit,
            kind: x.kind,
          }));
          for (const f of ouvintes) f();
        }),
      );
    }
    limpar(conteudo);
    MONTAR[rota.ecra](conteudo, ctx, rota);
  }

  async function iniciar() {
    janela.addEventListener("hashchange", desenhar);
    desenhar();
    const mcp = await conectar(janela);
    if (mcp) {
      fonte = new FonteMcp(mcp, { hoje });
      avisoFonte = "";
      desenhar();
    } else {
      // Já está a mostrar a demo: só falta explicar porquê, sem redesenhar o ecrã.
      avisoFonte =
        avisoInicial || "Sem ligação ao conector Health Hub: a mostrar dados de demonstração.";
      pintarAvisos();
    }
  }

  function parar() {
    janela.removeEventListener("hashchange", desenhar);
    limpeza.correr();
  }

  return { iniciar, desenhar, parar, fonte: () => fonte };
}
