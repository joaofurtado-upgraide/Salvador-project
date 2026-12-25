// Pequeno módulo à volta do Chart.js 4 (UMD do cdnjs) + chartjs-plugin-annotation. É o único sítio
// que toca nas globais `Chart`; os testes (jsdom não tem canvas) passam um duplo com a mesma forma:
//   { disponivel(), tema(), desenhar(canvas, config) -> { destroy() } | null }

const PLUGIN = "chartjs-plugin-annotation";

/** Cor resolvida de uma variável CSS (light-dark() só se resolve numa propriedade de cor). */
function corCss(janela, nome) {
  const sonda = janela.document.createElement("span");
  sonda.style.color = `var(${nome})`;
  sonda.style.display = "none";
  janela.document.body.append(sonda);
  const cor = janela.getComputedStyle(sonda).color;
  sonda.remove();
  return cor;
}

export function criarGraficos(janela) {
  let registado = false;
  const Chart = () => janela.Chart;

  function registar() {
    if (registado) return;
    const plugin = janela[PLUGIN];
    // O UMD do plugin não se regista sozinho.
    if (plugin) Chart().register(plugin);
    registado = true;
  }

  return {
    disponivel: () => typeof Chart() === "function",

    tema() {
      const c = (n) => corCss(janela, n);
      return {
        linha: c("--grafico-linha"),
        grelha: c("--grafico-grelha"),
        texto: c("--grafico-texto"),
        fundo: c("--grafico-fundo"),
        evento: c("--grafico-evento"),
        faixa: c("--grafico-faixa"),
        estados: {
          low: c("--ref-baixo"),
          normal: c("--ref-normal"),
          high: c("--ref-alto"),
          unknown: c("--ref-sem"),
        },
      };
    },

    desenhar(canvas, config) {
      if (!this.disponivel()) return null;
      registar();
      const grafico = new (Chart())(canvas, config);
      return { destroy: () => grafico.destroy() };
    },
  };
}
