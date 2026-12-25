// Construção do DOM sem innerHTML: todo o texto vem como nó de texto (valores do conector
// são dados, nunca markup).

const SVG_NS = "http://www.w3.org/2000/svg";

function aplicar(el, attrs) {
  for (const [k, v] of Object.entries(attrs ?? {})) {
    if (v === null || v === undefined || v === false) continue;
    if (k === "class") el.setAttribute("class", v);
    else if (k.startsWith("on") && typeof v === "function") el.addEventListener(k.slice(2), v);
    else if (v === true) el.setAttribute(k, "");
    else el.setAttribute(k, String(v));
  }
}

function juntar(el, filhos) {
  for (const f of filhos.flat(Infinity)) {
    if (f === null || f === undefined || f === false) continue;
    el.append(typeof f === "object" ? f : document.createTextNode(String(f)));
  }
  return el;
}

export function h(tag, attrs, ...filhos) {
  const el = document.createElement(tag);
  aplicar(el, attrs);
  return juntar(el, filhos);
}

export function svg(tag, attrs, ...filhos) {
  const el = document.createElementNS(SVG_NS, tag);
  aplicar(el, attrs);
  return juntar(el, filhos);
}

/** Como `el.append`, mas ignora null, undefined e false (que `append` escreveria como texto). */
export function anexar(el, ...filhos) {
  return juntar(el, filhos);
}

export function limpar(el) {
  el.replaceChildren();
  return el;
}

/** Conjunto de funções a correr quando se sai do ecrã (cancelar watches, destruir gráficos). */
export function criarLimpeza() {
  const fns = [];
  return {
    add(fn) {
      fns.push(fn);
      return fn;
    },
    correr() {
      while (fns.length) {
        try {
          fns.pop()();
        } catch {
          // Limpar nunca deve impedir a navegação.
        }
      }
    },
  };
}
