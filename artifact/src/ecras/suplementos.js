// Ecrã Suplementos: lista por bloco (com o estado de hoje), tomas da semana e histórico de mudanças.
import { estadoToma } from "../core/cores.js";
import { diaCurto, diaDaSemanaCurto, somarDias } from "../core/datas.js";
import { numero } from "../core/formatar.js";
import { estadoDeHoje, grelhaSemanal, historicoMudancas } from "../core/suplementos.js";
import { etiquetaEstado } from "../ui/componentes.js";
import { h, anexar } from "../ui/dom.js";
import { secao } from "../ui/secao.js";

function simboloToma(status) {
  const e = estadoToma(status);
  return h("span", { class: `toma ${e.classe}`, role: "img", "aria-label": e.rotulo }, e.simbolo);
}

function blocosDeHoje(el, [sup, tomas], ctx) {
  const hoje = estadoDeHoje(tomas);
  const blocos = sup.blocks.filter((b) => b.supplements.length > 0);
  anexar(
    el,
    ...blocos.map((b) =>
      h(
        "section",
        { class: "bloco-suplementos" },
        h("h3", { class: "titulo-secao" }, `${b.label} `, h("span", { class: "hora" }, b.time)),
        h(
          "ul",
          { class: "lista-suplementos" },
          b.supplements.map((s) =>
            h(
              "li",
              { class: "suplemento" },
              h(
                "span",
                { class: "suplemento-texto" },
                h("strong", null, s.name),
                ` · ${s.dose}`,
                s.with_food ? " · com comida" : "",
                s.reason ? h("span", { class: "nota bloco" }, s.reason) : null,
              ),
              hoje.has(s.name) ? simboloToma(hoje.get(s.name)) : null,
            ),
          ),
        ),
      ),
    ),
  );
  if (sup.stopped && sup.stopped.length > 0) {
    anexar(
      el,
      h(
        "details",
        { class: "detalhes" },
        h("summary", null, `Parados (${sup.stopped.length})`),
        h(
          "ul",
          { class: "lista-suplementos" },
          sup.stopped.map((s) =>
            h(
              "li",
              { class: "suplemento" },
              h("strong", null, s.name),
              ` · parou a ${diaCurto(ctx.dia(s.stopped_on), ctx.dia(ctx.hoje))}`,
            ),
          ),
        ),
      ),
    );
  }
}

function semana(el, [intakes], ctx) {
  const g = grelhaSemanal(intakes);
  const a = intakes.adherence;
  anexar(
    el,
    a
      ? h(
          "p",
          { class: "resumo-analises" },
          `Adesão: ${numero(a.total_pct, 1)} % (${a.taken} de ${a.expected} tomas esperadas).`,
        )
      : null,
    ...g.blocos.map((b) =>
      h(
        "div",
        { class: "grelha-bloco" },
        h("h3", { class: "titulo-secao" }, b.label),
        h(
          "table",
          { class: "grelha" },
          h(
            "thead",
            null,
            h(
              "tr",
              null,
              h("th", { scope: "col" }, h("span", { class: "so-leitor" }, "Suplemento")),
              g.dias.map((d) =>
                h(
                  "th",
                  { scope: "col", title: diaCurto(ctx.dia(d)) },
                  diaDaSemanaCurto(ctx.dia(d)),
                ),
              ),
            ),
          ),
          h(
            "tbody",
            null,
            b.linhas.map((l) =>
              h(
                "tr",
                null,
                h("th", { scope: "row" }, l.nome),
                l.celulas.map((c) =>
                  h(
                    "td",
                    null,
                    c
                      ? simboloToma(c)
                      : h(
                          "span",
                          { class: "toma toma-na", "aria-label": "Não era para tomar" },
                          "–",
                        ),
                  ),
                ),
              ),
            ),
          ),
        ),
      ),
    ),
    h(
      "p",
      { class: "legenda" },
      etiquetaEstado("Tomou", "toma-sim", "✓"),
      " ",
      etiquetaEstado("Não tomou", "toma-nao", "✗"),
      " ",
      etiquetaEstado("Sem resposta", "toma-sem", "·"),
    ),
  );
}

function historico(el, [mudancas], ctx) {
  const lista = historicoMudancas(mudancas);
  anexar(
    el,
    lista.length === 0
      ? h("p", { class: "nota" }, "Ainda não há mudanças registadas.")
      : h(
          "ul",
          { class: "lista-eventos" },
          lista.map((c) =>
            h(
              "li",
              null,
              h("span", { class: "data" }, diaCurto(ctx.dia(c.effective_date), ctx.dia(ctx.hoje))),
              c.summary_pt,
            ),
          ),
        ),
  );
}

export function montarSuplementos(raiz, ctx) {
  const hoje = ctx.hoje;
  anexar(
    raiz,
    h("h2", { class: "titulo-ecra" }, "Hoje"),
    secao(ctx, {
      pedidos: [
        { tool: "get_supplements", args: { date: hoje, include_stopped: true } },
        { tool: "get_intakes", args: { from: hoje, to: hoje } },
      ],
      render: (el, dados) => blocosDeHoje(el, dados, ctx),
    }).el,
    h("h2", { class: "titulo-ecra" }, "Tomas da semana"),
    secao(ctx, {
      pedidos: [{ tool: "get_intakes", args: { from: somarDias(hoje, -6), to: hoje } }],
      render: (el, dados) => semana(el, dados, ctx),
    }).el,
    h("h2", { class: "titulo-ecra" }, "Histórico de mudanças"),
    secao(ctx, {
      pedidos: [{ tool: "get_supplement_changes", args: {} }],
      render: (el, dados) => historico(el, dados, ctx),
    }).el,
  );
}
