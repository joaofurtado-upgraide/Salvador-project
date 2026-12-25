// Ecrã Hoje: frase do dia (com estado e data) e 4 cartões com a variação face à média de 30 dias.
import { diaLongo } from "../core/datas.js";
import { notaDiaDoValor, vistaFrase } from "../core/hoje.js";
import { origemRotulo, valorComUnidade, variacao, variacaoDelta } from "../core/formatar.js";
import { correrEscrita } from "../ui/escrita.js";
import { h, anexar } from "../ui/dom.js";
import { secao } from "../ui/secao.js";

function cartao(c, ctx) {
  // Desvios (temperatura) não têm % : mostra-se a diferença absoluta face à média.
  const porDelta = c.variation_pct === null && typeof c.delta === "number";
  const v = porDelta ? variacaoDelta(c.delta, c.unit, c.key) : variacao(c.variation_pct);
  const nota = notaDiaDoValor(c.value_day, ctx.hoje, ctx.dia);
  const origem = origemRotulo(c.source);
  return h(
    "a",
    { class: "cartao", href: `#metrica-${c.key}`, "aria-label": `${c.name}: ver o gráfico` },
    h("span", { class: "cartao-nome" }, c.name),
    c.value === null
      ? h("span", { class: "cartao-valor cartao-valor-vazio" }, "Sem dados recentes")
      : h("span", { class: "cartao-valor" }, valorComUnidade(c.value, c.unit, c.key)),
    h(
      "span",
      { class: `variacao variacao-${v.direcao ?? "nenhuma"}` },
      v.seta ? h("span", { "aria-hidden": "true" }, `${v.seta} `) : null,
      v.texto,
      c.avg_30d !== null && (c.variation_pct !== null || porDelta)
        ? h(
            "span",
            { class: "variacao-ref" },
            ` face à média de 30 dias (${valorComUnidade(c.avg_30d, c.unit, c.key)})`,
          )
        : null,
    ),
    nota ? h("span", { class: "cartao-nota" }, nota) : null,
    origem ? h("span", { class: "cartao-nota" }, `Fonte: ${origem}`) : null,
  );
}

function painelEscolha(ctx, atuais, aoFechar, aoGuardar) {
  let escolha = [...atuais];
  const estado = h("p", { class: "estado", role: "status" });
  const guardar = h("button", { class: "botao botao-principal", type: "button" }, "Guardar");
  const caixas = ctx.metricas().map((m) => {
    const caixa = h("input", { type: "checkbox", id: `esc-${m.key}`, value: m.key });
    caixa.checked = escolha.includes(m.key);
    caixa.addEventListener("change", () => {
      escolha = caixa.checked ? [...escolha, m.key] : escolha.filter((k) => k !== m.key);
      atualizar();
    });
    return { m, caixa };
  });
  function atualizar() {
    guardar.disabled = escolha.length !== 4 || ctx.demo;
    estado.textContent = ctx.demo
      ? "Na demonstração não se grava. Liga o conector Health Hub para escolher."
      : `${escolha.length} de 4 escolhidas. O Claude vai pedir a tua confirmação ao guardar.`;
  }
  guardar.addEventListener("click", () => {
    const metricas = [...escolha];
    correrEscrita(estado, () => ctx.source.call("set_today_metrics", { metrics: metricas }), {
      textoProgresso: "A guardar…",
      aoComecar: () => (guardar.disabled = true),
      aoSucesso: (r) => aoGuardar(r?.summary_pt ?? "Guardado."),
      aoAcabar: (ok) => {
        if (!ok) guardar.disabled = escolha.length !== 4 || ctx.demo;
      },
    });
  });
  atualizar();
  return h(
    "div",
    { class: "painel" },
    h("h2", { class: "titulo-secao" }, "Escolher as 4 métricas"),
    h(
      "ul",
      { class: "lista-escolha" },
      caixas.map(({ m, caixa }) =>
        h(
          "li",
          null,
          h("label", { class: "escolha", for: `esc-${m.key}` }, caixa, h("span", null, m.nome)),
        ),
      ),
    ),
    estado,
    h(
      "div",
      { class: "acoes" },
      guardar,
      h("button", { class: "botao", type: "button", onclick: aoFechar }, "Cancelar"),
    ),
  );
}

/**
 * Aviso de que o cron do serviço `jobs` parou (`get_status.jobs_heartbeat.stale`). Leitura à parte
 * e silenciosa: se o get_status falhar (ou não existir, como na demo), não se mostra nada e o ecrã
 * Hoje não é afetado.
 */
function avisoJobsParado(ctx) {
  const el = h(
    "p",
    { class: "aviso", role: "alert", hidden: true },
    "As tarefas automáticas (sincronização, backup, frase do dia) pararam. O operador tem de ver o serviço jobs.",
  );
  const parar = ctx.source.watch("get_status", {}, (ev) => {
    if (ev?.type !== "data") return;
    el.hidden = ev.data?.jobs_heartbeat?.stale !== true;
  });
  ctx.aoSair(parar);
  return el;
}

export function montarHoje(raiz, ctx) {
  anexar(raiz, h("p", { class: "data-longa" }, diaLongo(ctx.dia(ctx.hoje))));
  anexar(raiz, avisoJobsParado(ctx));
  let editando = false;
  let mensagem = "";
  let s = null;

  s = secao(ctx, {
    pedidos: [{ tool: "get_today", args: {} }],
    render(el, [d]) {
      const frase = vistaFrase(d.insight, ctx.hoje, ctx.dia);
      anexar(
        el,
        h(
          "figure",
          { class: `frase frase-${frase.estado}` },
          frase.texto ? h("blockquote", null, frase.texto) : null,
          h(
            "figcaption",
            null,
            frase.etiqueta,
            " ",
            h("span", { class: "nota-ai" }, "Interpretação da AI, não um facto."),
          ),
        ),
        h(
          "div",
          { class: "cartoes" },
          d.cards.map((c) => cartao(c, ctx)),
        ),
        mensagem ? h("p", { class: "estado", role: "status" }, mensagem) : null,
      );
      if (editando) {
        anexar(
          el,
          painelEscolha(
            ctx,
            d.cards.map((c) => c.key),
            () => {
              editando = false;
              s.repintar();
            },
            (texto) => {
              editando = false;
              mensagem = texto;
              s.recarregar();
            },
          ),
        );
      } else {
        anexar(
          el,
          h(
            "button",
            {
              class: "botao botao-discreto",
              type: "button",
              onclick: () => {
                editando = true;
                mensagem = "";
                s.repintar();
              },
            },
            "Escolher as métricas",
          ),
        );
      }
    },
  });
  anexar(raiz, s.el);
}
