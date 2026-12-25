// Gráficos como dados puros: a configuração do Chart.js constrói-se aqui (testável sem canvas)
// e o módulo ui/graficos.js só a entrega à biblioteca.
import { diaCurto, somarDias } from "./datas.js";
import { numero } from "./formatar.js";

function fimDoPeriodo(inicio, granularidade) {
  if (granularidade === "week") return somarDias(inicio, 7);
  if (granularidade === "month") {
    const [a, m] = inicio.split("-").map(Number);
    const proximo = m === 12 ? [a + 1, 1] : [a, m + 1];
    return `${proximo[0]}-${String(proximo[1]).padStart(2, "0")}-01`;
  }
  return somarDias(inicio, 1);
}

/**
 * Posição, na série, do período que contém `data` (para a linha vertical de uma mudança de
 * suplemento). `null` se a data cai fora da série.
 */
export function indiceEvento(series, granularidade, data) {
  if (!series.length) return null;
  let indice = null;
  for (let i = 0; i < series.length; i++) {
    if (series[i].period_start <= data) indice = i;
    else break;
  }
  if (indice === null) return null;
  const ultimo = series[series.length - 1].period_start;
  if (data >= fimDoPeriodo(ultimo, granularidade)) return null;
  return indice;
}

/** Texto do eixo e dica de cada ponto. */
export function rotuloPonto(periodStart, granularidade, dia, hoje) {
  const d = diaCurto(dia(periodStart), hoje);
  return granularidade === "week" ? `sem. de ${d}` : d;
}

/** Linhas verticais (plugin de anotações) das mudanças de suplementos no período. */
export function anotacoesEventos(eventos, series, granularidade, tema) {
  const anotacoes = {};
  const mostrarTexto = eventos.length <= 3;
  eventos.forEach((e, i) => {
    const idx = indiceEvento(series, granularidade, e.effective_date);
    if (idx === null) return;
    anotacoes[`mudanca${i}`] = {
      type: "line",
      scaleID: "x",
      value: idx,
      borderColor: tema.evento,
      borderWidth: 1.5,
      borderDash: [5, 4],
      label: {
        display: mostrarTexto,
        content: e.summary_pt,
        position: "start",
        backgroundColor: tema.fundo,
        color: tema.texto,
        font: { size: 11 },
        padding: 4,
      },
    };
  });
  return anotacoes;
}

/**
 * Configuração do gráfico de linha de uma métrica.
 * `dia` converte um dia da fonte no dia mostrado (a demo desloca as datas até hoje).
 */
export function construirGraficoMetrica({ metrica, eventos, tema, dia, hoje }) {
  const g = metrica.granularity;
  const pontos = metrica.series;
  const casas =
    metrica.unit === "passos" || metrica.unit === "bpm" || metrica.unit === "ms" ? 0 : 1;
  return {
    type: "line",
    data: {
      labels: pontos.map((p) => rotuloPonto(p.period_start, g, dia, hoje)),
      datasets: [
        {
          label: metrica.name,
          data: pontos.map((p) => p.value),
          borderColor: tema.linha,
          backgroundColor: tema.linha,
          borderWidth: 2,
          pointRadius: pontos.length > 40 ? 0 : 3,
          pointHoverRadius: 5,
          tension: 0.25,
          spanGaps: false,
        },
      ],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      animation: false,
      interaction: { mode: "index", intersect: false },
      plugins: {
        legend: { display: false },
        tooltip: {
          callbacks: {
            label: (c) => `${numero(c.parsed.y, casas)} ${metrica.unit}`,
          },
        },
        annotation: { annotations: anotacoesEventos(eventos, pontos, g, tema) },
      },
      scales: {
        x: {
          ticks: { color: tema.texto, maxTicksLimit: 6, maxRotation: 0 },
          grid: { display: false },
        },
        y: {
          ticks: { color: tema.texto, maxTicksLimit: 5 },
          grid: { color: tema.grelha },
        },
      },
    },
  };
}

/** Gráfico da evolução de um marcador, com a faixa da referência do laboratório. */
export function construirGraficoMarcador({ pontos, unidade, tema, dia, hoje }) {
  const ultimo = pontos[pontos.length - 1];
  const faixa =
    ultimo && ultimo.ref_low !== null && ultimo.ref_high !== null
      ? {
          referencia: {
            type: "box",
            yMin: ultimo.ref_low,
            yMax: ultimo.ref_high,
            backgroundColor: tema.faixa,
            borderWidth: 0,
          },
        }
      : {};
  return {
    type: "line",
    data: {
      labels: pontos.map((p) => diaCurto(dia(p.collected_on), hoje)),
      datasets: [
        {
          label: unidade,
          data: pontos.map((p) => p.valor),
          borderColor: tema.linha,
          backgroundColor: pontos.map((p) => tema.estados[p.ref_status] ?? tema.linha),
          pointRadius: 5,
          borderWidth: 2,
        },
      ],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      animation: false,
      plugins: { legend: { display: false }, annotation: { annotations: faixa } },
      scales: {
        x: { ticks: { color: tema.texto }, grid: { display: false } },
        y: { ticks: { color: tema.texto, maxTicksLimit: 5 }, grid: { color: tema.grelha } },
      },
    },
  };
}
