// Guarda determinística da frase do dia (G5): a frase descreve e cruza dados, nunca diagnostica
// nem recomenda. Função pura sobre texto; o LLM é instruído pelo prompt, mas só esta guarda decide.

export const MAX_SENTENCE_CHARS = 240;

export type GuardCode =
  | "empty"
  | "too_long"
  | "multiple_sentences"
  | "diagnostic"
  | "disease"
  | "treatment"
  | "advice"
  | "intake_command"
  | "alarm"
  | "english";

export type GuardResult =
  { ok: true } | { ok: false; code: GuardCode; reason: string; match?: string; where?: string };

/**
 * Padrões sobre o texto normalizado (minúsculas, sem acentos). Só formas de diagnóstico, doença,
 * tratamento, recomendação e imperativo. "toma"/"tomas" como substantivo ("adesão às tomas") é
 * descrição legítima: só se recusam as formas de ordem ("toma o", "tome", "tomes") e nunca a
 * palavra isolada.
 */
const PADROES: ReadonlyArray<{ code: GuardCode; re: RegExp; reason: string }> = [
  { code: "diagnostic", re: /\bdiagnos\w*/, reason: "não pode diagnosticar" },
  {
    code: "disease",
    re: /\b(doenc\w*|patolog\w*|sindrome\w*|sintoma\w*|disturbio\w*|perturbacao|apneia\w*|diabet\w*|hipertens\w*|hipotens\w*|depress\w*|ansiedade|burnout|infec\w*|anemia|insonia|sobretreino|overtraining|covid|gripe)\b/,
    reason: "não pode nomear doenças nem sintomas",
  },
  {
    code: "treatment",
    re: /\b(tratamento\w*|tratar|tratad[oa]s?|terapeutic\w*|terapia\w*|prescri\w*|receit(a|ar|ou)\b)/,
    reason: "não pode falar de tratamento",
  },
  {
    code: "advice",
    re: new RegExp(
      "\\b(" +
        [
          "deves",
          "devias",
          "devia",
          "deverias",
          "recomend\\w*",
          "aconselh\\w*",
          "sugiro",
          "sugerimos",
          "sugere-se",
          "convem",
          "convinha",
          "seria (bom|melhor|ideal|preferivel)",
          "tens de",
          "precisas",
          "necessitas",
          "tenta",
          "tente",
          "experimenta",
          "experimente",
          "evita",
          "evite",
          "consulta (um|o|a|uma)",
          "consulte",
          "fala com",
          "fale com",
          "marca (uma )?consulta",
          "aumenta (a|o|as|os) (tua|teu|tuas|teus)",
          "reduz (a|o|as|os) (tua|teu|tuas|teus)",
          "durma",
          "descanse",
          "mantem-te",
        ].join("|") +
        ")\\b",
    ),
    reason: "não pode recomendar nem aconselhar (nem usar o imperativo)",
  },
  {
    code: "intake_command",
    re: /\b(tome|tomes|toma\s+(o|a|os|as|um|uma|mais|menos)\b)/,
    reason: "não pode mandar tomar suplementos",
  },
  {
    code: "alarm",
    re: /\b(preocupant\w*|alarmant\w*|anormal\w*|anormais|anomalia\w*|perigos\w*)\b/,
    reason: "não pode qualificar valores como preocupantes",
  },
  {
    code: "english",
    re: /\b(you should|should|recommend\w*|diagnos(is|e)\w*|disease|treatment)\b/,
    reason: "tem de estar em português",
  },
];

function normalizar(t: string): string {
  return t
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase();
}

/** Fim de frase seguido de nova frase (maiúscula): "A. B". Decimais (62,5; 1.2) não contam. */
const OUTRA_FRASE = /[.!?…]\s+\p{Lu}/u;

export function checkText(texto: string): GuardResult {
  const t = texto.trim();
  if (!t) return { ok: false, code: "empty", reason: "a frase está vazia" };
  if (t.length > MAX_SENTENCE_CHARS) {
    return {
      ok: false,
      code: "too_long",
      reason: `a frase tem mais de ${MAX_SENTENCE_CHARS} caracteres`,
    };
  }
  if (OUTRA_FRASE.test(t)) {
    return { ok: false, code: "multiple_sentences", reason: "tem de ser uma única frase" };
  }
  const n = normalizar(t);
  for (const p of PADROES) {
    const m = p.re.exec(n);
    if (m) {
      const match = m[0].trim();
      return { ok: false, code: p.code, match, reason: `${p.reason} (apareceu "${match}")` };
    }
  }
  return { ok: true };
}

/** Verifica a frase e cada frase por métrica. O motivo diz onde falhou, sem repetir o texto. */
export function checkInsight(sentence: string, perMetric: Record<string, string>): GuardResult {
  const principal = checkText(sentence);
  if (!principal.ok)
    return { ...principal, where: "sentence", reason: motivo("sentence", principal) };
  for (const [chave, texto] of Object.entries(perMetric)) {
    const r = checkText(texto);
    if (!r.ok) {
      const where = `per_metric.${chave}`;
      return { ...r, where, reason: motivo(where, r) };
    }
  }
  return { ok: true };
}

/** Frases por métrica recusadas, com o motivo de cada uma. */
export function failedPerMetric(
  perMetric: Record<string, string>,
): Array<{ key: string; reason: string }> {
  const falhas: Array<{ key: string; reason: string }> = [];
  for (const [key, texto] of Object.entries(perMetric)) {
    const r = checkText(texto);
    if (!r.ok) falhas.push({ key, reason: motivo(`per_metric.${key}`, r) });
  }
  return falhas;
}

function motivo(where: string, r: Extract<GuardResult, { ok: false }>): string {
  return `${where}: ${r.reason}`;
}

/** Os padrões e a normalização da guarda, para o teste G5 do dossiê (o PDF não os pode conter). */
export { PADROES as GUARD_PATTERNS, normalizar as normalizeForGuard };
