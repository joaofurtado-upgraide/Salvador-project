import { describe, expect, it } from "vitest";
import { evolucaoPorMarcador, nomeMarcador, ordenarMarcadores } from "../src/core/analises.js";
import { fraseDaMetrica, notaDiaDoValor, vistaFrase } from "../src/core/hoje.js";
import {
  anotacoesEventos,
  construirGraficoMarcador,
  construirGraficoMetrica,
  indiceEvento,
} from "../src/core/series.js";
import { estadoDeHoje, grelhaSemanal, historicoMudancas } from "../src/core/suplementos.js";
import { NOMES_MARCADORES } from "../src/core/nomes-marcadores.js";
import { dataset, lerJson } from "./ajudas.js";

const ds = dataset().responses;
const semDeslocacao = (d) => d;
const TEMA = {
  linha: "#1",
  grelha: "#2",
  texto: "#3",
  fundo: "#4",
  evento: "#5",
  faixa: "#6",
  estados: {},
};

describe("frase do dia (estado e data)", () => {
  const base = { requested_day: "2026-12-14", per_metric: null, source: "derivados" };

  it("pronta: frase de hoje", () => {
    const v = vistaFrase(
      { ...base, status: "ready", day: "2026-12-14", sentence: "Dormiste 7 h." },
      "2026-12-14",
      semDeslocacao,
    );
    expect(v).toEqual({ estado: "ready", texto: "Dormiste 7 h.", etiqueta: "Frase do dia · hoje" });
  });

  it("pendente: mostra a anterior com o seu dia", () => {
    const v = vistaFrase(
      { ...base, status: "pending", day: "2026-12-13", sentence: "Ontem foi calmo." },
      "2026-12-14",
      semDeslocacao,
    );
    expect(v.estado).toBe("pending");
    expect(v.texto).toBe("Ontem foi calmo.");
    expect(v.etiqueta).toContain("Frase de ontem");
  });

  it("nunca houve", () => {
    const v = vistaFrase(
      { ...base, status: "none", day: null, sentence: null },
      "2026-12-14",
      semDeslocacao,
    );
    expect(v.texto).toBeNull();
    expect(v.estado).toBe("none");
  });

  it("frase própria de uma métrica", () => {
    expect(fraseDaMetrica({ per_metric: { hrv: "A HRV desceu." } }, "hrv")).toBe("A HRV desceu.");
    expect(fraseDaMetrica({ per_metric: { hrv: { sentence: "Outra." } } }, "hrv")).toBe("Outra.");
    expect(fraseDaMetrica({ per_metric: null }, "hrv")).toBeNull();
  });

  it("valor que não é de hoje diz de que dia é", () => {
    expect(notaDiaDoValor("2026-12-14", "2026-12-14", semDeslocacao)).toBe("");
    expect(notaDiaDoValor("2026-12-13", "2026-12-14", semDeslocacao)).toBe("Valor de ontem");
    expect(notaDiaDoValor(null, "2026-12-14", semDeslocacao)).toBe("");
  });
});

describe("linhas verticais das mudanças de suplementos", () => {
  const dia = [
    { period_start: "2026-12-08" },
    { period_start: "2026-12-09" },
    { period_start: "2026-12-10" },
  ];
  const semanas = [{ period_start: "2026-12-07" }, { period_start: "2026-12-14" }];

  it("dia exato, dia sem dados e fora da série", () => {
    expect(indiceEvento(dia, "day", "2026-12-09")).toBe(1);
    expect(indiceEvento(dia, "day", "2026-12-07")).toBeNull();
    expect(indiceEvento(dia, "day", "2026-12-11")).toBeNull();
  });

  it("semana: o dia cai no período que o contém", () => {
    expect(indiceEvento(semanas, "week", "2026-12-11")).toBe(0);
    expect(indiceEvento(semanas, "week", "2026-12-20")).toBe(1);
    expect(indiceEvento(semanas, "week", "2026-12-21")).toBeNull();
  });

  it("anotações só para eventos dentro da série; texto só se forem poucos", () => {
    const a = anotacoesEventos(
      [
        { effective_date: "2026-12-09", summary_pt: "Magnésio: almoço → noite" },
        { effective_date: "2025-01-01", summary_pt: "fora" },
      ],
      dia,
      "day",
      TEMA,
    );
    expect(Object.keys(a)).toHaveLength(1);
    expect(a.mudanca0).toMatchObject({ type: "line", scaleID: "x", value: 1 });
    expect(a.mudanca0.label).toMatchObject({ display: true, content: "Magnésio: almoço → noite" });
  });

  it("gráfico de 30 dias da HRV com a linha de 'Magnésio: noite → almoço'", () => {
    const d = ds['get_metrics|{"from":"2026-11-15","metrics":["hrv"],"to":"2026-12-14"}'];
    const config = construirGraficoMetrica({
      metrica: d.metrics[0],
      eventos: d.events,
      tema: TEMA,
      dia: semDeslocacao,
      hoje: "2026-12-14",
    });
    expect(config.data.datasets[0].data).toHaveLength(d.metrics[0].series.length);
    const anot = Object.values(config.options.plugins.annotation.annotations);
    expect(anot.map((x) => x.label.content)).toContain("Magnésio: noite → almoço");
  });

  it("1 ano vem agregado (semanas) e cabe num gráfico pequeno", () => {
    const d = ds['get_metrics|{"from":"2025-12-15","metrics":["hrv"],"to":"2026-12-14"}'];
    expect(d.metrics[0].granularity).toBe("week");
    expect(d.metrics[0].series.length).toBeLessThan(60);
    const config = construirGraficoMetrica({
      metrica: d.metrics[0],
      eventos: d.events,
      tema: TEMA,
      dia: semDeslocacao,
      hoje: "2026-12-14",
    });
    expect(config.data.labels[0]).toMatch(/^sem\. de /);
    // Muitos eventos: só linhas, sem texto sobreposto.
    const anot = Object.values(config.options.plugins.annotation.annotations);
    expect(d.events.length).toBeGreaterThan(3);
    expect(anot.length).toBeGreaterThan(0);
    expect(anot.every((x) => x.label.display === false)).toBe(true);
  });
});

describe("análises", () => {
  const hist = ds['get_labs|{"view":"history"}'];
  const ultimos = ds["get_labs|{}"];

  it("nome do marcador em português", () => {
    expect(nomeMarcador("acido_urico")).toBe("Ácido úrico");
    expect(nomeMarcador("coisa_nova_x")).toBe("Coisa nova x");
  });

  it("todos os marcadores do dataset têm nome do dicionário", () => {
    for (const l of ultimos.labs) {
      expect(NOMES_MARCADORES).toHaveProperty([l.marker]);
    }
  });

  it("evolução: último valor face ao anterior, em ordem de data", () => {
    const e = evolucaoPorMarcador(hist.labs).get("acido_urico");
    expect(e.pontos.map((p) => p.collected_on)).toEqual(["2026-09-25", "2026-11-30"]);
    expect(e.anterior.valor).toBe(5.4);
    expect(e.variacaoPct).toBeCloseTo(((7.6 - 5.4) / 5.4) * 100, 0);
  });

  it("unidades misturadas: só os pontos na unidade do último, com valor e referência originais", () => {
    const L = (data, value, unit, ref_low, ref_high, conv, variation_pct = null) => ({
      marker: "m",
      value,
      unit,
      value_converted: conv?.[0] ?? null,
      unit_converted: conv?.[1] ?? null,
      ref_low,
      ref_high,
      ref_status: "normal",
      collected_on: data,
      variation_pct,
    });
    const r = evolucaoPorMarcador([
      L("2026-01-01", 90, "mg/dL", 70, 100, [5, "mmol/L"]),
      L("2026-02-01", 5.2, "mmol/L", 3.9, 5.6),
      L("2026-03-01", 5.5, "mmol/L", 3.9, 5.6, undefined, 5.8),
    ]).get("m");
    expect(r.pontos.map((p) => p.valor)).toEqual([5.2, 5.5]);
    expect(r.pontos.every((p) => p.unidade === "mmol/L" && p.ref_high === 5.6)).toBe(true);
    expect(r.outrasUnidades).toBe(1);
    // a variação vem do servidor (variation_pct), não se calcula aqui
    expect(r.variacaoPct).toBe(5.8);
    const config = construirGraficoMarcador({
      pontos: r.pontos,
      unidade: "mmol/L",
      tema: TEMA,
      dia: semDeslocacao,
      hoje: "2026-12-14",
    });
    expect(config.data.datasets[0].data).toEqual([5.2, 5.5]);
    expect(config.options.plugins.annotation.annotations.referencia).toMatchObject({
      yMin: 3.9,
      yMax: 5.6,
    });
  });

  it("o ponto final noutra unidade deixa de fora os antigos, mesmo com valor convertido", () => {
    const r = evolucaoPorMarcador([
      {
        marker: "k",
        value: 5,
        unit: "mmol/L",
        value_converted: null,
        unit_converted: null,
        ref_low: 4,
        ref_high: 6,
        ref_status: "normal",
        collected_on: "2026-01-01",
      },
      {
        marker: "k",
        value: 90,
        unit: "mg/dL",
        value_converted: 5,
        unit_converted: "mmol/L",
        ref_low: 70,
        ref_high: 100,
        ref_status: "normal",
        collected_on: "2026-02-01",
      },
    ]).get("k");
    expect(r.pontos.map((p) => p.valor)).toEqual([90]);
    expect(r.outrasUnidades).toBe(1);
    expect(r.variacaoPct).toBeNull();
  });

  it("só um ponto: sem evolução", () => {
    const e = evolucaoPorMarcador(
      hist.labs.filter((l) => l.marker === "hemoglobina").slice(0, 1),
    ).get("hemoglobina");
    expect(e.variacaoPct).toBeNull();
    expect(e.anterior).toBeNull();
  });

  it("fora da referência primeiro", () => {
    const o = ordenarMarcadores(ultimos.labs);
    const fora = ultimos.labs.filter(
      (l) => l.ref_status === "high" || l.ref_status === "low",
    ).length;
    expect(fora).toBe(ultimos.out_of_range_count);
    for (let i = 0; i < fora; i++) expect(["high", "low"]).toContain(o[i].ref_status);
    expect(["high", "low"]).not.toContain(o[fora].ref_status);
  });
});

describe("suplementos", () => {
  const sem = ds['get_intakes|{"from":"2026-12-08","to":"2026-12-14"}'];

  it("grelha: um dia por coluna, blocos pela ordem do dia", () => {
    const g = grelhaSemanal(sem);
    expect(g.dias).toHaveLength(7);
    expect(g.blocos.map((b) => b.key)).toEqual(["manha", "almoco", "jantar", "noite"]);
    const q10 = g.blocos[0].linhas.find((l) => l.nome === "Coenzima Q10");
    expect(q10.celulas).toHaveLength(7);
    expect(q10.celulas[0]).toBe("no_answer");
  });

  it("o magnésio muda de bloco: noite antes, almoço depois, com células vazias onde não era esperado", () => {
    const g = grelhaSemanal(sem);
    const nome = "Magnésio (bisglicinato)";
    const noite = g.blocos
      .find((b) => b.key === "jantar" || b.key === "noite")
      ?.linhas.find((l) => l.nome === nome);
    const almoco = g.blocos.find((b) => b.key === "almoco").linhas.find((l) => l.nome === nome);
    expect(almoco.celulas.some((c) => c === null)).toBe(true);
    if (noite) expect(noite.celulas.some((c) => c === null)).toBe(true);
  });

  it("estado de hoje por nome", () => {
    const m = estadoDeHoje(ds['get_intakes|{"from":"2026-12-14","to":"2026-12-14"}']);
    expect(m.get("Coenzima Q10")).toBe("taken");
    expect(m.get("Probiótico")).toBe("not_taken");
  });

  it("histórico: as mudanças mais recentes primeiro", () => {
    const h = historicoMudancas(ds["get_supplement_changes|{}"]);
    expect(h[0].summary_pt).toBe("Magnésio: noite → almoço");
    expect(h.map((c) => c.effective_date)).toEqual(
      [...h.map((c) => c.effective_date)].sort().reverse(),
    );
  });
});

describe("nomes dos marcadores", () => {
  it("coincidem com o dicionário do servidor (chave e nome)", () => {
    const dic = lerJson("../server/src/domain/markers/dictionary.json");
    expect(Object.keys(NOMES_MARCADORES).sort()).toEqual(dic.map((m) => m.key).sort());
    for (const m of dic) expect(NOMES_MARCADORES[m.key]).toBe(m.name_pt);
  });
});
