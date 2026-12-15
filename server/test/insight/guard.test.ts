import { describe, expect, it } from "vitest";
import {
  checkInsight,
  checkText,
  failedPerMetric,
  MAX_SENTENCE_CHARS,
} from "../../src/domain/insight/guard.js";

const aceites = [
  "O sono de hoje é melhor do que a média dos últimos 30 dias.",
  "A HRV começa a subir nos últimos 4 dias.",
  "A descida deve-se ao treino de ontem, segundo o Strain da Whoop.",
  "O Strain foi o mais alto do mês e a HRV ficou abaixo da média.",
  "A temperatura teve um desvio de 0,3 °C, o mais grave do mês em valor absoluto.",
  "A frequência cardíaca é importante para o Recovery e subiu 2 bpm.",
  "O magnésio deixa de ser tomado à noite desde 11 de dezembro.",
  "O corpo precisa de menos tempo na cama nos dias de mais Strain, segundo os dados.",
  "A HRV média dos últimos 30 dias foi de 62 ms e desceu nos 4 dias desde que o magnésio passou para o almoço.",
  "A adesão às tomas de magnésio foi de 93 % e o sono profundo ficou 8 min abaixo da média.",
  "Nas noites de menor duração do sono, o Recovery da Whoop e a Readiness da Oura desceram juntos.",
  "A toma da noite teve menos respostas do que a do almoço.",
  "O desvio da temperatura esteve dentro da média do mês.",
  "Hoje o Strain foi mais alto do que em 80 % dos últimos 30 dias.",
  "O magnésio mudou de bloco e a frequência cardíaca em repouso subiu 2 bpm.",
];

const recusadas: Array<[string, string]> = [
  ["Isto é um DIAGNÓSTICO de apneia do sono.", "diagnostic"],
  ["O diagnóstico parece claro.", "diagnostic"],
  ["Estás com uma doença no sono.", "disease"],
  ["DOENÇA", "disease"],
  ["Podes ter uma patologia cardíaca.", "disease"],
  ["Deves dormir mais.", "advice"],
  ["deves reduzir o café", "advice"],
  ["Recomendo que durmas mais cedo.", "advice"],
  ["RECOMENDAMOS descanso.", "advice"],
  ["É recomendado descansar.", "advice"],
  ["Aconselho uma consulta.", "advice"],
  ["Sugiro mudar o horário do magnésio.", "advice"],
  ["Convém dormir mais.", "advice"],
  ["Seria bom treinar menos.", "advice"],
  ["Tens de dormir mais.", "advice"],
  ["Precisas de descansar.", "advice"],
  ["Evita o café à tarde.", "advice"],
  ["Tenta deitar-te mais cedo.", "advice"],
  ["Consulta um médico.", "advice"],
  ["Fala com o teu médico sobre isto.", "advice"],
  ["Toma o magnésio ao almoço.", "intake_command"],
  ["Tome mais magnésio.", "intake_command"],
  ["Não tomes o magnésio à noite.", "intake_command"],
  ["Um tratamento para o sono.", "treatment"],
  ["Pode ser tratado com suplementos.", "treatment"],
  ["Precisa de prescrição.", "treatment"],
  ["Isto é preocupante.", "alarm"],
  ["Valores anormais de HRV.", "alarm"],
  ["Sinais de diabetes.", "disease"],
  ["Sinais de burnout.", "disease"],
  ["Pode ser insónia.", "disease"],
  ["Isto sugere uma infeção.", "disease"],
  ["You should sleep more.", "english"],
];

describe("guarda da frase do dia (G5)", () => {
  it.each(aceites)("aceita descrição: %s", (t) => {
    expect(checkText(t)).toEqual({ ok: true });
  });

  it.each(recusadas)("recusa %s", (t, codigo) => {
    const r = checkText(t);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.code).toBe(codigo);
  });

  it("o motivo traz a palavra apanhada", () => {
    const r = checkText("Recomendo mais sono.");
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toContain("recomendo");
  });

  it("failedPerMetric devolve só as frases recusadas", () => {
    expect(
      failedPerMetric({ hrv: "A HRV desceu.", sono_duracao: "Deves dormir mais." }).map(
        (f) => f.key,
      ),
    ).toEqual(["sono_duracao"]);
  });

  it("ignora acentos e maiúsculas", () => {
    expect(checkText("INSONIA").ok).toBe(false);
    expect(checkText("insónia").ok).toBe(false);
    expect(checkText("Recomendação").ok).toBe(false);
    expect(checkText("diagnostico").ok).toBe(false);
  });

  it("'toma' como substantivo é descrição legítima", () => {
    expect(checkText("A adesão às tomas foi de 90 %.").ok).toBe(true);
    expect(checkText("Houve 27 tomas de magnésio em 30 dias.").ok).toBe(true);
    expect(checkText("A toma de magnésio passou para o almoço.").ok).toBe(true);
  });

  it("recusa frase vazia, longa ou com mais de uma frase", () => {
    expect(checkText("   ")).toMatchObject({ ok: false, code: "empty" });
    expect(checkText("A".repeat(MAX_SENTENCE_CHARS + 1))).toMatchObject({
      ok: false,
      code: "too_long",
    });
    expect(checkText("A HRV desceu. O sono também desceu.")).toMatchObject({
      ok: false,
      code: "multiple_sentences",
    });
    expect(checkText("A HRV média foi de 62,5 ms (1.2 desvios).").ok).toBe(true);
  });

  it("checkInsight verifica a frase e cada frase por métrica, com o motivo", () => {
    expect(checkInsight("A HRV desceu.", { hrv: "A HRV desceu 4 ms." })).toEqual({ ok: true });
    const r = checkInsight("A HRV desceu.", { hrv: "Deves dormir mais." });
    expect(r).toMatchObject({ ok: false, code: "advice", where: "per_metric.hrv" });
    if (!r.ok) expect(r.reason).toContain("per_metric.hrv");
  });
});
