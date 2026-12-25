import { criarApp } from "./app.js";
import { hojeLocal } from "./core/datas.js";
import { criarGraficos } from "./ui/graficos.js";

async function arrancar() {
  const raiz = document.getElementById("app");
  let dataset = { anchor: hojeLocal(), responses: {} };
  let avisoInicial = "";
  try {
    const r = await fetch("data/dataset.json");
    if (!r.ok) throw new Error(String(r.status));
    dataset = await r.json();
  } catch (e) {
    avisoInicial = `Não foi possível carregar os dados de demonstração (${e?.message ?? "erro"}).`;
  }
  const app = criarApp({
    raiz,
    janela: window,
    dataset,
    graficos: criarGraficos(window),
    avisoInicial,
  });
  await app.iniciar();
}

arrancar();
