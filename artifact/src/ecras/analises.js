// Ecrã Análises: último valor de cada marcador, evolução e cor só face à referência do laboratório.
// Não há valores "ótimos" nem diagnósticos: factos e a origem de cada um.
import { evolucaoPorMarcador, nomeMarcador, ordenarMarcadores } from "../core/analises.js";
import { estadoReferencia, varCorReferencia } from "../core/cores.js";
import { diaCurto } from "../core/datas.js";
import { ligacaoSegura } from "../core/documentos.js";
import {
  numero,
  numeroComSinal,
  plural,
  referenciaTexto,
  valorMarcador,
} from "../core/formatar.js";
import { construirGraficoMarcador } from "../core/series.js";
import { etiquetaEstado, minigrafico, segmentado } from "../ui/componentes.js";
import { h, anexar } from "../ui/dom.js";
import { correrEscrita } from "../ui/escrita.js";
import { secao } from "../ui/secao.js";

const FILTROS = [
  { id: "todos", rotulo: "Todos" },
  { id: "fora", rotulo: "Fora da referência" },
];

function linhaEvolucao(ev, ctx) {
  if (!ev || ev.pontos.length < 2 || !ev.anterior) return null;
  const quando = diaCurto(ctx.dia(ev.anterior.collected_on), ctx.dia(ctx.hoje));
  const texto =
    ev.variacaoPct === null
      ? `Havia ${numero(ev.anterior.valor, 2)} ${ev.anterior.unidade} a ${quando}.`
      : `${numeroComSinal(ev.variacaoPct, 1)} % face a ${quando} (${numero(ev.anterior.valor, 2)} ${ev.anterior.unidade}).`;
  return h("span", { class: "evolucao" }, texto);
}

function detalhe(l, ev, ctx, historicoTruncado) {
  const caixa = h("div", { class: "detalhe-marcador" });
  const preencher = (evolucao) => {
    const pontos = evolucao?.pontos ?? [];
    if (pontos.length === 0) return;
    const tela = h("canvas", {
      role: "img",
      "aria-label": `Evolução de ${nomeMarcador(l.marker)}`,
    });
    if (pontos.length > 1 && ctx.graficos.disponivel()) {
      anexar(caixa, h("div", { class: "grafico grafico-baixo" }, tela));
      const g = ctx.graficos.desenhar(
        tela,
        construirGraficoMarcador({
          pontos,
          unidade: pontos[pontos.length - 1].unidade,
          tema: ctx.graficos.tema(),
          dia: ctx.dia,
          hoje: ctx.dia(ctx.hoje),
        }),
      );
      if (g) ctx.aoSair(() => g.destroy());
    }
    anexar(
      caixa,
      evolucao?.outrasUnidades > 0
        ? h(
            "p",
            { class: "nota" },
            `${evolucao.outrasUnidades} ${plural(evolucao.outrasUnidades, "valor noutra unidade não mostrado", "valores noutra unidade não mostrados")}.`,
          )
        : null,
      h(
        "table",
        { class: "tabela" },
        h(
          "thead",
          null,
          h(
            "tr",
            null,
            ["Data", "Valor", "Referência", "Laboratório"].map((t) => h("th", { scope: "col" }, t)),
          ),
        ),
        h(
          "tbody",
          null,
          [...pontos].reverse().map((p) => {
            const e = estadoReferencia(p.ref_status);
            return h(
              "tr",
              null,
              h("td", null, diaCurto(ctx.dia(p.collected_on), ctx.dia(ctx.hoje))),
              h(
                "td",
                null,
                valorMarcador(p.original),
                " ",
                etiquetaEstado(e.rotulo, e.classe, e.simbolo),
              ),
              h("td", null, referenciaTexto(p.original) || "—"),
              h("td", null, p.lab ?? "—"),
            );
          }),
        ),
      ),
    );
  };
  if (historicoTruncado) {
    anexar(caixa, h("p", { class: "estado" }, "A carregar o histórico…"));
    ctx.source
      .fetch("get_labs", { view: "history", marker: l.marker })
      .then((d) => {
        caixa.replaceChildren();
        preencher(evolucaoPorMarcador(d.labs).get(l.marker));
      })
      .catch((e) => {
        caixa.replaceChildren(h("p", { class: "estado estado-erro" }, e.mensagem));
      });
  } else {
    preencher(ev);
  }
  if (l.document_id) {
    anexar(
      caixa,
      h(
        "p",
        { class: "nota" },
        `Origem: ${l.origin === "documento" ? "documento" : l.origin}${l.lab ? `, ${l.lab}` : ""}.`,
      ),
    );
  }
  return caixa;
}

function linhaMarcador(l, ev, ctx, historicoTruncado) {
  const e = estadoReferencia(l.ref_status);
  const ref = referenciaTexto(l);
  let painel = null;
  const botao = h(
    "button",
    { class: "linha-marcador", type: "button", "aria-expanded": "false" },
    h("span", { class: "marcador-nome" }, nomeMarcador(l.marker)),
    h("span", { class: "marcador-valor" }, valorMarcador(l)),
    etiquetaEstado(e.rotulo, e.classe, e.simbolo),
    h(
      "span",
      { class: "marcador-meta" },
      ref ? `Referência ${ref}${l.unit ? ` ${l.unit}` : ""}` : "Sem referência numérica",
      ` · ${diaCurto(ctx.dia(l.collected_on), ctx.dia(ctx.hoje))}`,
      l.lab ? ` · ${l.lab}` : "",
    ),
    l.value_converted !== null && l.value_converted !== undefined && l.unit_converted
      ? h(
          "span",
          { class: "marcador-meta" },
          `Equivale a ${numero(l.value_converted, 2)} ${l.unit_converted}`,
        )
      : null,
    linhaEvolucao(ev, ctx),
    ev && ev.pontos.length > 1
      ? minigrafico(
          ev.pontos.map((p) => p.valor),
          varCorReferencia(l.ref_status),
          `Evolução de ${nomeMarcador(l.marker)}: ${ev.pontos.length} valores`,
        )
      : null,
  );
  const item = h("li", { class: `marcador ${e.classe}` }, botao);
  botao.addEventListener("click", () => {
    const aberto = botao.getAttribute("aria-expanded") === "true";
    botao.setAttribute("aria-expanded", aberto ? "false" : "true");
    if (aberto) {
      painel?.remove();
      painel = null;
    } else {
      painel = detalhe(l, ev, ctx, historicoTruncado);
      item.append(painel);
    }
  });
  return item;
}

/**
 * Botão "Dossiê": `build_dossier` gera o PDF no servidor (só dados, com a origem de cada um) e
 * devolve uma ligação de 15 minutos, que se abre por um `<a href>` (a página não consegue
 * descarregar o PDF: a CSP bloqueia o `fetch`). Para escolher secções, período ou médico, é na conversa.
 */
function blocoDossie(ctx) {
  const estado = h("p", { class: "estado", role: "status", "aria-live": "polite" });
  const botao = h(
    "button",
    {
      class: "botao botao-principal",
      type: "button",
      onclick: () =>
        correrEscrita(estado, () => ctx.source.call("build_dossier", {}), {
          textoProgresso: "A gerar o dossiê…",
          aoComecar: () => (botao.disabled = true),
          aoAcabar: () => (botao.disabled = false),
          aoSucesso: (r) => {
            estado.replaceChildren(r?.message_pt ?? "Dossiê gerado.", " ");
            if (ligacaoSegura(r?.url)) {
              anexar(
                estado,
                h(
                  "a",
                  {
                    class: "botao botao-principal",
                    href: r.url,
                    target: "_blank",
                    rel: "noopener noreferrer",
                  },
                  "Abrir o dossiê",
                ),
              );
            }
          },
        }),
    },
    "Dossiê",
  );
  return [
    h("div", { class: "barra-titulo" }, h("h2", { class: "titulo-ecra" }, "Análises"), botao),
    estado,
    h(
      "p",
      { class: "nota" },
      "O dossiê junta os últimos 12 meses (medicação, suplementos, análises, Whoop e Oura, medições) só com dados e a origem de cada um. Para escolher secções, período ou médico, pede ao Claude na conversa.",
    ),
  ];
}

export function montarAnalises(raiz, ctx) {
  let filtro = "todos";
  const s = secao(ctx, {
    pedidos: [
      { tool: "get_labs", args: {} },
      { tool: "get_labs", args: { view: "history" } },
    ],
    render(el, [ultimos, historico]) {
      const evolucao = evolucaoPorMarcador(historico.labs);
      const desenhar = () => {
        const linhas = ultimos.labs.filter(
          (l) => filtro === "todos" || l.ref_status === "high" || l.ref_status === "low",
        );
        lista.replaceChildren(
          ...(linhas.length === 0
            ? [h("li", { class: "estado" }, "Nenhum marcador fora da referência.")]
            : ordenarMarcadores(linhas).map((l) =>
                linhaMarcador(l, evolucao.get(l.marker), ctx, historico.truncated),
              )),
        );
      };
      const lista = h("ul", { class: "lista-marcadores" });
      const controlo = h("div", { class: "controlo" });
      const montarControlo = () =>
        controlo.replaceChildren(
          segmentado(
            FILTROS,
            filtro,
            (id) => {
              filtro = id;
              montarControlo();
              desenhar();
            },
            "Filtro",
          ),
        );
      montarControlo();
      anexar(
        el,
        h(
          "p",
          { class: "resumo-analises" },
          `${ultimos.count} ${plural(ultimos.count, "marcador", "marcadores")}, ${ultimos.out_of_range_count} fora da referência do laboratório.`,
        ),
        controlo,
        lista,
        h(
          "p",
          { class: "nota" },
          "A cor mostra só onde o valor está face à referência de cada laboratório. Não há valores ideais definidos. Só aparecem análises que confirmaste.",
        ),
      );
      desenhar();
    },
  });
  anexar(raiz, ...blocoDossie(ctx), s.el);
}
