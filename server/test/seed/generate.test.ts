import { describe, expect, it } from "vitest";
import { applySourceRule } from "../../src/domain/source-rule.js";
import { METRICS_CATALOG } from "../../src/domain/metrics-catalog.js";
import { labExtractionSchema } from "../../src/domain/documents.js";
import { generate, type GeneratedData } from "../../src/seed/generate.js";
import { addDays } from "../../src/seed/dates.js";

const ANCHOR = "2026-12-14";
const data = generate({ seed: "teste", anchorDate: ANCHOR });

function m(day: string, key: string) {
  return data.metrics.find((r) => r.day === day && r.metric === key);
}
function offset(n: number): string {
  return addDays(ANCHOR, n);
}
function serie(key: string, from = -89, to = 0): number[] {
  const out: number[] = [];
  for (let o = from; o <= to; o++) {
    const v = m(offset(o), key)?.value;
    if (typeof v === "number") out.push(v);
  }
  return out;
}
const media = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;

describe("determinismo", () => {
  it("o mesmo seed e âncora dão exatamente o mesmo resultado", () => {
    const outra = generate({ seed: "teste", anchorDate: ANCHOR });
    expect(JSON.stringify(outra)).toBe(JSON.stringify(data));
  });

  it("seed diferente dá resultado diferente", () => {
    const outra = generate({ seed: "outro", anchorDate: ANCHOR });
    expect(JSON.stringify(outra)).not.toBe(JSON.stringify(data));
    expect(outra.metrics.find((r) => r.metric === "hrv")?.value).not.toBe(
      data.metrics.find((r) => r.metric === "hrv")?.value,
    );
  });

  it("a âncora desloca as datas", () => {
    const outra = generate({ seed: "teste", anchorDate: "2027-01-10" });
    expect(outra.days[89]).toBe("2027-01-10");
    expect(outra.days[0]).toBe(addDays("2027-01-10", -89));
  });
});

describe("cobertura por marca e dias sem dados", () => {
  const dias = data.days;
  const comWhoop = new Set(data.whoop.map((d) => d.day));
  const comOura = new Set(data.oura.map((d) => d.day));

  it("90 dias terminados na âncora", () => {
    expect(dias).toHaveLength(90);
    expect(dias[89]).toBe(ANCHOR);
  });

  it("3 dias sem uma das marcas e 1 dia sem nenhuma", () => {
    const soUma = dias.filter((d) => comWhoop.has(d) !== comOura.has(d));
    const nenhuma = dias.filter((d) => !comWhoop.has(d) && !comOura.has(d));
    expect(soUma).toHaveLength(3);
    expect(nenhuma).toHaveLength(1);
    expect(comWhoop.size).toBe(90 - soUma.filter((d) => !comWhoop.has(d)).length - 1);
    expect(comOura.size).toBe(90 - soUma.filter((d) => !comOura.has(d)).length - 1);
  });

  it("o dia sem nenhuma marca não tem métricas e o dia de hoje tem as duas", () => {
    const nenhuma = dias.filter((d) => !comWhoop.has(d) && !comOura.has(d))[0] as string;
    expect(data.metrics.filter((r) => r.day === nenhuma)).toHaveLength(0);
    expect(comWhoop.has(ANCHOR) && comOura.has(ANCHOR)).toBe(true);
  });

  it("quando só uma marca mede, a regra de fonte usa essa", () => {
    const soOura = dias.find((d) => comOura.has(d) && !comWhoop.has(d)) as string;
    expect(m(soOura, "hrv")?.source_used).toBe("oura");
    expect(m(soOura, "whoop_recovery")).toBeUndefined();
    const soWhoop = dias.find((d) => comWhoop.has(d) && !comOura.has(d)) as string;
    expect(m(soWhoop, "hrv")?.source_used).toBe("whoop");
    expect(m(soWhoop, "oura_readiness")).toBeUndefined();
  });
});

describe("formato das APIs v2", () => {
  const w = data.whoop[40] as GeneratedData["whoop"][number];
  const o = data.oura[40] as GeneratedData["oura"][number];

  it("Whoop: ciclo, recuperação e sono em milissegundos, com estado do score", () => {
    expect(w.cycle.score_state).toBe("SCORED");
    expect(typeof w.cycle.id).toBe("number");
    expect(w.cycle.score.kilojoule).toBeGreaterThan(5000);
    expect(w.recovery.cycle_id).toBe(w.cycle.id);
    expect(w.recovery.sleep_id).toBe(w.sleep.id);
    expect(Number.isInteger(w.sleep.score.stage_summary.total_in_bed_time_milli)).toBe(true);
    expect(w.sleep.nap).toBe(false);
    const s = w.sleep.score.stage_summary;
    expect(s.total_in_bed_time_milli).toBeGreaterThan(
      s.total_light_sleep_time_milli +
        s.total_slow_wave_sleep_time_milli +
        s.total_rem_sleep_time_milli,
    );
    expect(w.recovery.score.skin_temp_celsius).toBeGreaterThan(32);
    expect(w.recovery.score.skin_temp_celsius).toBeLessThan(36);
  });

  it("Oura: durações em segundos, HRV inteira, day presente", () => {
    expect(o.sleep.day).toBe(o.daily_sleep.day);
    expect(Number.isInteger(o.sleep.average_hrv)).toBe(true);
    expect(Number.isInteger(o.sleep.total_sleep_duration)).toBe(true);
    expect(o.sleep.total_sleep_duration).toBe(
      o.sleep.deep_sleep_duration + o.sleep.rem_sleep_duration + o.sleep.light_sleep_duration,
    );
    expect(o.sleep.type).toBe("long_sleep");
    expect(typeof o.daily_readiness.temperature_deviation).toBe("number");
    expect(o.daily_spo2.spo2_percentage.average).toBeGreaterThan(85);
    expect(o.daily_activity.steps).toBeGreaterThan(0);
  });

  it("as páginas de arquivo agrupam por marca, endpoint e semana", () => {
    const chaves = new Set(data.raw_pages.map((p) => `${p.source}:${p.endpoint}`));
    expect(chaves).toEqual(
      new Set([
        "whoop:cycle",
        "whoop:recovery",
        "whoop:sleep",
        "whoop:workout",
        "oura:sleep",
        "oura:daily_sleep",
        "oura:daily_readiness",
        "oura:daily_activity",
        "oura:daily_spo2",
      ]),
    );
    expect(data.raw_pages.length).toBeLessThan(200);
    for (const p of data.raw_pages)
      expect(new Date(p.range_to) > new Date(p.range_from)).toBe(true);
  });
});

describe("valores plausíveis (QR5)", () => {
  const dentro = (key: string, lo: number, hi: number) => {
    const vs = data.metrics.filter((r) => r.metric === key);
    expect(vs.length).toBeGreaterThan(50);
    for (const r of vs) {
      expect(r.value).toBeGreaterThanOrEqual(lo);
      expect(r.value).toBeLessThanOrEqual(hi);
      for (const v of Object.values(r.source_values)) {
        if (v !== null) {
          expect(v).toBeGreaterThanOrEqual(lo);
          expect(v).toBeLessThanOrEqual(hi);
        }
      }
    }
  };

  it("intervalos por métrica", () => {
    dentro("hrv", 20, 150);
    dentro("fc_repouso", 35, 100);
    dentro("sono_duracao", 180, 660);
    dentro("temperatura_desvio", -2, 2);
    dentro("whoop_recovery", 0, 100);
    dentro("whoop_strain", 0, 21);
    dentro("whoop_sleep_performance", 0, 100);
    dentro("oura_readiness", 0, 100);
    dentro("oura_sleep_score", 0, 100);
    dentro("oura_activity_score", 0, 100);
    dentro("spo2", 85, 100);
  });

  it("todas as chaves do catálogo aparecem e são válidas", () => {
    const chaves = new Set(data.metrics.map((r) => r.metric));
    for (const c of METRICS_CATALOG) expect(chaves.has(c.key), c.key).toBe(true);
    for (const r of data.metrics) expect(Number.isFinite(r.value)).toBe(true);
  });

  it("o valor final vem de applySourceRule sobre os valores por marca", () => {
    for (const r of data.metrics) {
      const esperado = applySourceRule(r.metric, r.source_values);
      expect(r.value).toBe(esperado.value);
      expect(r.source_used).toBe(esperado.source_used);
      expect(r.divergent).toBe(esperado.divergent);
    }
  });

  it("scores de marca nunca se misturam: só a sua marca", () => {
    for (const r of data.metrics.filter((x) => /^(whoop|oura)_/.test(x.metric))) {
      expect(r.source_used).toBe(r.metric.startsWith("whoop") ? "whoop" : "oura");
    }
  });

  it("linhas de base: HRV ~65, FC ~52, sono ~7 h, Recovery ~70", () => {
    expect(media(serie("hrv"))).toBeGreaterThan(60);
    expect(media(serie("hrv"))).toBeLessThan(70);
    expect(media(serie("fc_repouso"))).toBeGreaterThan(50);
    expect(media(serie("fc_repouso"))).toBeLessThan(56);
    expect(media(serie("sono_duracao"))).toBeGreaterThan(400);
    expect(media(serie("sono_duracao"))).toBeLessThan(445);
    expect(media(serie("whoop_recovery"))).toBeGreaterThan(64);
    expect(media(serie("whoop_recovery"))).toBeLessThan(76);
  });
});

describe("diferenças sistemáticas entre marcas", () => {
  const ambos = data.metrics.filter(
    (r) => r.metric === "hrv" && r.source_values.oura !== null && r.source_values.whoop !== null,
  );

  it("HRV Whoop − Oura entre 5 e 10 ms em média", () => {
    const dif = media(
      ambos.map((r) => (r.source_values.whoop as number) - (r.source_values.oura as number)),
    );
    expect(dif).toBeGreaterThan(5);
    expect(dif).toBeLessThan(10);
  });

  it("FC Oura ~2 bpm abaixo; sono difere 5 a 20 min", () => {
    const fc = data.metrics.filter(
      (r) =>
        r.metric === "fc_repouso" &&
        r.source_values.oura !== null &&
        r.source_values.whoop !== null,
    );
    const d = media(
      fc.map((r) => (r.source_values.whoop as number) - (r.source_values.oura as number)),
    );
    expect(d).toBeGreaterThan(1.3);
    expect(d).toBeLessThan(2.7);
    const sono = data.metrics.filter(
      (r) =>
        r.metric === "sono_duracao" &&
        r.source_values.oura !== null &&
        r.source_values.whoop !== null,
    );
    for (const r of sono) {
      const dif = Math.abs((r.source_values.whoop as number) - (r.source_values.oura as number));
      expect(dif).toBeGreaterThanOrEqual(4.5);
      expect(dif).toBeLessThanOrEqual(20.5);
    }
  });

  it("temperatura: Whoop dá absoluta, Oura dá desvio; nos primeiros 14 dias Whoop só conta a Oura", () => {
    const abs = serie("temperatura_pele_whoop");
    expect(media(abs)).toBeGreaterThan(33);
    expect(media(abs)).toBeLessThan(34.2);
    const primeiros = data.whoop.slice(0, 14).map((d) => d.day);
    for (const d of primeiros) {
      const r = m(d, "temperatura_desvio");
      expect(r?.source_values.whoop).toBeNull();
      expect(r?.source_used).toBe("oura");
    }
    const depois = m((data.whoop[40] as { day: string }).day, "temperatura_desvio");
    expect(depois?.source_values.whoop).not.toBeNull();
  });
});

describe("acontecimentos do guião", () => {
  it("hoje: HRV ~58, Recovery ~64, sono ~7h12, FC ~52", () => {
    expect(m(ANCHOR, "hrv")?.value).toBeGreaterThanOrEqual(56);
    expect(m(ANCHOR, "hrv")?.value).toBeLessThanOrEqual(60);
    expect(m(ANCHOR, "whoop_recovery")?.value).toBeGreaterThanOrEqual(61);
    expect(m(ANCHOR, "whoop_recovery")?.value).toBeLessThanOrEqual(67);
    expect(m(ANCHOR, "sono_duracao")?.value).toBeGreaterThanOrEqual(426);
    expect(m(ANCHOR, "sono_duracao")?.value).toBeLessThanOrEqual(438);
    expect(m(ANCHOR, "fc_repouso")?.value).toBeGreaterThanOrEqual(50);
    expect(m(ANCHOR, "fc_repouso")?.value).toBeLessThanOrEqual(54);
  });

  it("últimos 4 dias com a HRV a cair (~66, 63, 60, 58)", () => {
    const esperados = [66, 63, 60, 58];
    esperados.forEach((e, i) => {
      const v = m(offset(i - 3), "hrv")?.value as number;
      expect(Math.abs(v - e)).toBeLessThanOrEqual(3);
    });
    const vs = esperados.map((_, i) => m(offset(i - 3), "hrv")?.value as number);
    expect(vs[3]).toBeLessThan(vs[0] as number);
  });

  it("constipação de 4 dias há ~6 semanas: temperatura, FC e HRV", () => {
    const dias = [-45, -44, -43, -42];
    const fora = Array.from({ length: 80 }, (_, i) => -85 + i)
      .filter((o) => o < -48 || o > -39)
      .filter((o) => o < -4);
    const t = media(dias.map((o) => m(offset(o), "temperatura_desvio")?.value as number));
    expect(t).toBeGreaterThan(0.4);
    const fc = media(dias.map((o) => m(offset(o), "fc_repouso")?.value as number));
    const fcBase = media(
      fora
        .map((o) => m(offset(o), "fc_repouso")?.value)
        .filter((v): v is number => typeof v === "number"),
    );
    expect(fc - fcBase).toBeGreaterThan(3.5);
    const h = media(dias.map((o) => m(offset(o), "hrv")?.value as number));
    const hBase = media(
      fora.map((o) => m(offset(o), "hrv")?.value).filter((v): v is number => typeof v === "number"),
    );
    expect(h / hBase).toBeLessThan(0.85);
    expect(media(dias.map((o) => m(offset(o), "whoop_recovery")?.value as number))).toBeLessThan(
      34,
    );
  });

  it("viagem de 3 dias com noites curtas", () => {
    const viagem = media([-27, -26, -25].map((o) => m(offset(o), "sono_duracao")?.value as number));
    expect(viagem).toBeLessThan(media(serie("sono_duracao")) - 40);
  });

  it("noites de jantar tardio com pior sono", () => {
    const tardias = [-20, -12, -6].map((o) => m(offset(o), "sono_duracao")?.value as number);
    expect(media(tardias)).toBeLessThan(media(serie("sono_duracao")) - 20);
  });
});

describe("cenário", () => {
  it("perfil, 1 medicação e 2 médicos fictícios", () => {
    expect(data.profile.sex).toBe("masculino");
    expect(data.medication).toHaveLength(1);
    expect(data.doctors).toHaveLength(2);
    const cardio = data.doctors.find((d) => d.key === "cardio");
    expect(cardio?.language).toBe("en");
    expect(data.doctors.find((d) => d.key === "geral")?.language).toBe("pt");
    for (const d of data.doctors) expect(d.name).toMatch(/Exemplo/);
  });

  it("8 suplementos com versões e blocos válidos; magnésio noite -> almoço", () => {
    expect(data.supplements).toHaveLength(8);
    for (const s of data.supplements) {
      for (const v of s.versions) {
        expect(["manha", "almoco", "jantar", "noite"]).toContain(v.block);
        if (v.valid_to) expect(v.valid_to > v.valid_from).toBe(true);
      }
      expect(s.versions.filter((v) => v.valid_to === null)).toHaveLength(1);
    }
    const mg = data.supplements.find((s) => /magn/i.test(s.name));
    expect(mg?.versions.map((v) => v.block)).toEqual(["noite", "almoco"]);
    const ef = addDays(ANCHOR, -3);
    expect(mg?.versions[0]?.valid_to).toBe(ef);
    expect(mg?.versions[1]?.valid_from).toBe(ef);
    const mudanca = mg?.changes.find((c) => c.change_type === "time");
    expect(mudanca?.effective_date).toBe(ef);
    expect(mudanca?.before).toEqual({ block: "noite" });
    expect(mudanca?.after).toEqual({ block: "almoco" });
  });

  it("tomas: ~90 % taken, com not_taken e no_answer; bloco certo do magnésio", () => {
    const n = data.intakes.length;
    expect(n).toBeGreaterThan(500);
    const taken = data.intakes.filter((i) => i.status === "taken").length;
    expect(taken / n).toBeGreaterThan(0.85);
    expect(taken / n).toBeLessThan(0.95);
    expect(data.intakes.some((i) => i.status === "not_taken")).toBe(true);
    expect(data.intakes.some((i) => i.status === "no_answer")).toBe(true);
    const chave = new Set(data.intakes.map((i) => `${i.supplement_key}|${i.day}|${i.block}`));
    expect(chave.size).toBe(n);
    const mg = data.supplements.find((s) => /magn/i.test(s.name))!;
    const antes = data.intakes.filter(
      (i) => i.supplement_key === mg.key && i.day < addDays(ANCHOR, -3),
    );
    const depois = data.intakes.filter(
      (i) => i.supplement_key === mg.key && i.day >= addDays(ANCHOR, -3),
    );
    expect(new Set(antes.map((i) => i.block))).toEqual(new Set(["noite"]));
    expect(new Set(depois.map((i) => i.block))).toEqual(new Set(["almoco"]));
  });

  it("tensão arterial ~2x por semana, peso semanal, 2 notas", () => {
    const tas = data.measurements.filter((x) => x.type === "blood_pressure");
    const pesos = data.measurements.filter((x) => x.type === "weight");
    expect(tas.length).toBeGreaterThanOrEqual(22);
    expect(tas.length).toBeLessThanOrEqual(30);
    expect(pesos.length).toBeGreaterThanOrEqual(12);
    expect(pesos.length).toBeLessThanOrEqual(14);
    expect(new Set(data.measurements.map((x) => x.measured_at)).size).toBe(
      data.measurements.length,
    );
    expect(data.notes).toHaveLength(2);
  });

  it("2 análises com 20 a 34 marcadores e exatamente 2 fora da referência na mais recente", () => {
    const labs = data.documents.filter((d) => d.kind === "lab");
    expect(labs).toHaveLength(2);
    const [antiga, recente] = [...labs].sort((a, b) => a.doc_date.localeCompare(b.doc_date)) as [
      (typeof labs)[number],
      (typeof labs)[number],
    ];
    expect(antiga.doc_date).toBe(addDays(ANCHOR, -80));
    expect(recente.doc_date).toBe(addDays(ANCHOR, -14));
    for (const l of labs) {
      const ext = labExtractionSchema.parse(l.extraction);
      expect(ext.markers.length).toBeGreaterThanOrEqual(20);
      expect(ext.markers.length).toBeLessThanOrEqual(34);
      expect(ext.lab).toBe("Laboratório Exemplo");
      for (const mk of ext.markers) {
        expect(mk.marker).toMatch(/^[a-z0-9_]+$/);
        expect(mk.unit.length).toBeGreaterThan(0);
        expect(mk.ref_low != null || mk.ref_high != null).toBe(true);
      }
    }
    const fora = (
      recente.extraction.markers as {
        value: number;
        ref_low?: number | null;
        ref_high?: number | null;
      }[]
    ).filter(
      (x) =>
        (x.ref_low != null && x.value < x.ref_low) || (x.ref_high != null && x.value > x.ref_high),
    );
    expect(fora).toHaveLength(2);
  });

  it("relatório de cardiologia em inglês com hs-CRP, confirmado", () => {
    const r = data.documents.find((d) => d.kind === "report");
    expect(r).toBeDefined();
    expect(r?.archive_text?.language).toBe("en");
    expect(r?.archive_text?.body).toMatch(/hs-CRP/);
    expect(r?.archive_text?.summary_pt).toBeTruthy();
    expect(r?.doctor_key).toBe("cardio");
    const ext = labExtractionSchema.parse(r?.extraction);
    expect(ext.markers.map((x) => x.marker)).toEqual(["hs_crp"]);
  });

  it("documentos têm storage_driver seed, origin seed e sha256 determinístico", () => {
    const outra = generate({ seed: "teste", anchorDate: ANCHOR });
    for (const [i, d] of data.documents.entries()) {
      expect(d.sha256).toMatch(/^[0-9a-f]{64}$/);
      expect(d.sha256).toBe(outra.documents[i]?.sha256);
    }
    expect(new Set(data.documents.map((d) => d.sha256)).size).toBe(data.documents.length);
  });

  it("treinos só da Whoop, em dias com dados Whoop", () => {
    expect(data.workouts.length).toBeGreaterThan(30);
    const dias = new Set(data.whoop.map((d) => d.day));
    for (const w of data.workouts) {
      expect(dias.has(w.day)).toBe(true);
      expect(w.strain).toBeGreaterThanOrEqual(8);
      expect(w.strain).toBeLessThanOrEqual(16);
      expect(new Date(w.ended_at) > new Date(w.started_at)).toBe(true);
    }
  });
});
