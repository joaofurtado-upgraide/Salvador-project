// Secção de um ecrã alimentada por uma ou mais leituras: A carregar → dados → erro por código.
import { h, limpar, anexar } from "./dom.js";

function blocoErro(texto, ...acoes) {
  return h("div", { class: "estado estado-erro", role: "alert" }, h("p", null, texto), ...acoes);
}

/**
 * @param ctx contexto do ecrã (fonte, aoPerderConector, aoSair, atualizadoEm).
 * @param opcoes `pedidos`: [{tool, args}]; `render(el, dados, meta)` com os dados pela mesma ordem.
 * @returns `{ el, recarregar, parar, repintar }` (repintar redesenha com os últimos dados, sem pedir de novo)
 */
export function secao(ctx, { pedidos, render, classe = "" }) {
  const el = h("section", { class: `secao ${classe}`.trim(), "aria-busy": "true" });
  let paragens = [];
  let dados = [];
  let ultimos = null;
  let aviso = null;
  let geracao = 0;
  // Leituras que pedem autorização: o botão "Autorizar" repete todas de uma vez.
  const pendentes = new Set();

  const parar = () => {
    for (const p of paragens) p();
    paragens = [];
  };
  ctx.aoSair(parar);

  const carregando = () => {
    limpar(el);
    anexar(el, h("p", { class: "estado" }, "A carregar…"));
  };

  function mostrar(meta) {
    el.removeAttribute("aria-busy");
    limpar(el);
    if (aviso) anexar(el, h("p", { class: "aviso", role: "status" }, aviso));
    const corpo = h("div", { class: "corpo" });
    anexar(el, corpo);
    render(corpo, ultimos, meta);
  }

  function aoErro(e, i) {
    if (e.categoria === "sem_conector") {
      ctx.aoPerderConector(e.mensagem);
      return;
    }
    if (ultimos && !e.retira) {
      aviso = `Sem atualização: ${e.mensagem}`;
      mostrar({});
      return;
    }
    ultimos = null;
    el.removeAttribute("aria-busy");
    limpar(el);
    const acoes = [];
    if (e.categoria === "transitorio" || e.categoria === "ferramenta") {
      acoes.push(
        h("button", { class: "botao", type: "button", onclick: iniciar }, "Tentar outra vez"),
      );
    }
    if (e.categoria === "aprovacao") {
      pendentes.add(i);
      acoes.push(
        h(
          "button",
          {
            class: "botao botao-principal",
            type: "button",
            onclick: async (ev) => {
              ev.currentTarget.disabled = true;
              try {
                await Promise.all(
                  [...pendentes].map(async (j) => {
                    dados[j] = await ctx.source.fetch(pedidos[j].tool, pedidos[j].args);
                  }),
                );
                pendentes.clear();
                if (dados.every((d) => d !== undefined)) {
                  ultimos = [...dados];
                  aviso = null;
                  mostrar({});
                }
              } catch (err) {
                limpar(el);
                anexar(el, blocoErro(err.mensagem ?? "Não foi possível autorizar."));
              }
            },
          },
          "Autorizar",
        ),
      );
    }
    anexar(el, blocoErro(e.mensagem, ...acoes));
  }

  function iniciar() {
    parar();
    const minha = ++geracao;
    pendentes.clear();
    dados = new Array(pedidos.length).fill(undefined);
    ultimos = null;
    aviso = null;
    carregando();
    pedidos.forEach((p, i) => {
      paragens.push(
        ctx.source.watch(p.tool, p.args, (ev) => {
          if (minha !== geracao) return;
          if (ev.type === "error") return aoErro(ev.error, i);
          dados[i] = ev.data;
          aviso = null;
          if (ev.storedAt) ctx.atualizadoEm(ev.storedAt);
          if (dados.every((d) => d !== undefined)) {
            ultimos = [...dados];
            mostrar({ storedAt: ev.storedAt });
          }
        }),
      );
    });
  }

  iniciar();
  return { el, recarregar: iniciar, parar, repintar: () => ultimos && mostrar({}) };
}
