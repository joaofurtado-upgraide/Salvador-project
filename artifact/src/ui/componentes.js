// Peças pequenas e reutilizáveis (todas com alvos de toque de pelo menos 44 px no CSS).
import { svg, h } from "./dom.js";

/** Controlo segmentado (períodos). */
export function segmentado(opcoes, atual, aoMudar, rotulo) {
  return h(
    "div",
    { class: "segmentado", role: "group", "aria-label": rotulo },
    opcoes.map((o) =>
      h(
        "button",
        {
          type: "button",
          class: "segmento",
          "aria-pressed": o.id === atual ? "true" : "false",
          onclick: () => aoMudar(o.id),
        },
        o.rotulo,
      ),
    ),
  );
}

/** Etiqueta de estado: texto + símbolo, a cor é só reforço. */
export function etiquetaEstado(rotulo, classe, simbolo) {
  return h(
    "span",
    { class: `etiqueta ${classe}` },
    simbolo ? h("span", { "aria-hidden": "true" }, `${simbolo} `) : null,
    rotulo,
  );
}

/** Mini-gráfico em SVG (sem canvas) para a evolução de um marcador. */
export function minigrafico(valores, corVar, rotulo) {
  const L = 96;
  const A = 28;
  const pad = 3;
  const min = Math.min(...valores);
  const max = Math.max(...valores);
  const span = max - min || 1;
  const pontos = valores.map((v, i) => [
    pad + (i * (L - 2 * pad)) / Math.max(valores.length - 1, 1),
    A - pad - ((v - min) / span) * (A - 2 * pad),
  ]);
  const ultimo = pontos[pontos.length - 1];
  return svg(
    "svg",
    { class: "minigrafico", viewBox: `0 0 ${L} ${A}`, role: "img", "aria-label": rotulo },
    svg("polyline", {
      points: pontos.map((p) => p.map((n) => n.toFixed(1)).join(",")).join(" "),
      fill: "none",
      stroke: "currentColor",
      "stroke-width": "1.5",
      opacity: "0.55",
    }),
    svg("circle", {
      cx: ultimo[0].toFixed(1),
      cy: ultimo[1].toFixed(1),
      r: "3.2",
      style: `fill: var(${corVar})`,
    }),
  );
}
