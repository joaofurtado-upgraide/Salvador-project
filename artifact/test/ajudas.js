import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const AQUI = dirname(fileURLToPath(import.meta.url));

export function lerJson(relativo) {
  return JSON.parse(readFileSync(resolve(AQUI, "..", relativo), "utf8"));
}

export const dataset = () => lerJson("data/dataset.json");
export const calls = () => lerJson("data/calls.json");

/** Espera que as microtarefas e os temporizadores a zero corram. */
export const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));

export const TEMA = {
  linha: "#1",
  grelha: "#2",
  texto: "#3",
  fundo: "#4",
  evento: "#5",
  faixa: "#6",
  estados: {},
};

export function graficosFalsos({ disponivel = true } = {}) {
  const g = {
    configs: [],
    destruidos: 0,
    disponivel: () => disponivel,
    tema: () => TEMA,
    desenhar(canvas, config) {
      g.configs.push(config);
      return disponivel ? { destroy: () => g.destruidos++ } : null;
    },
  };
  return g;
}

export function armazemFalso() {
  const dados = new Map();
  return { dados, getItem: (k) => dados.get(k) ?? null, setItem: (k, v) => dados.set(k, v) };
}
