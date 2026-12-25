// Ecrã Métrica: frase própria e gráfico 7 d / 30 d / 1 a, com as mudanças de suplementos como linhas
// verticais. O servidor devolve 1 ano já agregado por semana.
import { diaCurto } from "../core/datas.js";
import { fraseDaMetrica } from "../core/hoje.js";
import { origemRotulo, valorComUnidade } from "../core/formatar.js";
import { metricaPorChave } from "../core/metricas.js";
import { PERIODOS, janela } from "../core/periodos.js";
import { construirGraficoMetrica, rotuloPonto } from "../core/series.js";
import { segmentado } from "../ui/componentes.js";
import { h, limpar, anexar } from "../ui/dom.js";
import { secao } from "../ui/secao.js";

function resumo(m) {
  const linhas = [];
  if (m.period_avg !== null) {
    linhas.push(`Média do período: ${valorComUnidade(m.period_avg, m.unit, m.key)}.`);
  }
  if (m.prev_30d_avg !== null) {
    linhas.push(`Média dos 30 dias anteriores: ${valorComUnidade(m.prev_30d_avg, m.unit, m.key)}.`);
  }
  if (m.missing_days > 0) linhas.push(`Dias sem dados: ${m.missing_days}.`);
  return linhas;
}

function tabelaValores(m, ctx) {
  return h(
    "details",
    { class: "detalhes" },
    h("summary", null, "Ver os valores"),
    h(
      "table",
      { class: "tabela" },
      h(
        "thead",
        null,
        h("tr", null, h("th", { scope: "col" }, "Período"), h("th", { scope: "col" }, "Valor")),
      ),
      h(
        "tbody",
        null,
        [...m.series]
          .reverse()
          .map((p) =>
            h(
              "tr",
              null,
              h("td", null, rotuloPonto(p.period_start, m.granularity, ctx.dia, ctx.dia(ctx.hoje))),
              h("td", null, p.value === null ? "—" : valorComUnidade(p.value, m.unit, m.key)),
            ),
          ),
      ),
    ),
  );
}

export function montarMetrica(raiz, ctx, chave) {
  const nav = h("nav", { class: "chips", "aria-label": "Métricas" });
  const titulo = h("h2", { class: "titulo-ecra" });
  const pintarMetricas = () => {
    const lista = ctx.metricas();
    const def = lista.find((x) => x.key === chave) ?? metricaPorChave(chave);
    titulo.textContent = def?.nome ?? chave;
    nav.replaceChildren(
      ...lista.map((x) =>
        h(
          "a",
          {
            class: "chip",
            href: `#metrica-${x.key}`,
            "aria-current": x.key === chave ? "page" : null,
          },
          x.curto,
        ),
      ),
    );
  };
  pintarMetricas();
  ctx.aoMudarMetricas(pintarMetricas);
  anexar(raiz, nav, titulo);

  // Frase própria da métrica (interpretação da AI).
  const frase = secao(ctx, {
    pedidos: [{ tool: "get_daily_insight", args: {} }],
    classe: "secao-frase",
    render(el, [ins]) {
      const t = fraseDaMetrica(ins, chave);
      anexar(
        el,
        t
          ? h(
              "figure",
              { class: "frase frase-ready" },
              h("blockquote", null, t),
              h("figcaption", null, "Interpretação da AI, não um facto."),
            )
          : h("p", { class: "nota" }, "Ainda não há uma frase para esta métrica."),
      );
    },
  });
  anexar(raiz, frase.el);

  let periodo = ctx.prefs.periodo();
  const controlo = h("div", { class: "controlo" });
  const bloco = h("div", { class: "bloco-grafico" });
  anexar(raiz, controlo, bloco);

  let grafico = null;
  let atual = null;
  const destruir = () => {
    grafico?.destroy();
    grafico = null;
  };
  ctx.aoSair(destruir);

  function desenharPeriodo() {
    atual?.parar();
    destruir();
    limpar(controlo).append(
      segmentado(
        PERIODOS,
        periodo,
        (id) => {
          periodo = id;
          ctx.prefs.gravarPeriodo(id);
          desenharPeriodo();
        },
        "Período",
      ),
    );
    limpar(bloco);
    const { from, to } = janela(periodo, ctx.hoje);
    const s = secao(ctx, {
      pedidos: [{ tool: "get_metrics", args: { metrics: [chave], from, to } }],
      render(el, [d]) {
        destruir();
        const m = d.metrics.find((x) => x.key === chave) ?? d.metrics[0];
        if (!m || m.series.length === 0) {
          anexar(el, h("p", { class: "estado" }, "Sem dados neste período."));
          return;
        }
        const eventos = d.events ?? [];
        const aviso =
          m.granularity !== "day"
            ? h(
                "p",
                { class: "nota" },
                `Valores agregados por ${m.granularity === "week" ? "semana" : "mês"}.`,
              )
            : null;
        const tela = h("canvas", {
          role: "img",
          "aria-label": `Gráfico de ${m.name} de ${diaCurto(ctx.dia(from))} a ${diaCurto(ctx.dia(to))}`,
        });
        anexar(
          el,
          aviso,
          h("div", { class: "grafico" }, tela),
          h(
            "div",
            { class: "resumo" },
            resumo(m).map((t) => h("p", null, t)),
          ),
          m.kind === "brand_score"
            ? h("p", { class: "nota" }, "Score de marca: não se mistura com os de outras marcas.")
            : m.series[m.series.length - 1]
              ? h(
                  "p",
                  { class: "nota" },
                  `Fonte: ${origemRotulo(m.series[m.series.length - 1].source_used) || "Whoop e Oura"}.`,
                )
              : null,
        );
        const config = construirGraficoMetrica({
          metrica: m,
          eventos,
          tema: ctx.graficos.tema(),
          dia: ctx.dia,
          hoje: ctx.dia(ctx.hoje),
        });
        grafico = ctx.graficos.desenhar(tela, config);
        if (!grafico) {
          tela.replaceWith(
            h(
              "p",
              { class: "estado" },
              "O gráfico não está disponível agora. Os valores estão na tabela.",
            ),
          );
        }
        anexar(
          el,
          h(
            "div",
            { class: "eventos" },
            h("h3", { class: "titulo-secao" }, "Mudanças de suplementos no período"),
            eventos.length === 0
              ? h("p", { class: "nota" }, "Sem mudanças neste período.")
              : h(
                  "ul",
                  { class: "lista-eventos" },
                  eventos.map((e) =>
                    h(
                      "li",
                      null,
                      h("span", { class: "data" }, diaCurto(ctx.dia(e.effective_date))),
                      e.summary_pt,
                    ),
                  ),
                ),
          ),
          tabelaValores(m, ctx),
        );
      },
    });
    atual = s;
    bloco.append(s.el);
  }
  desenharPeriodo();
}
