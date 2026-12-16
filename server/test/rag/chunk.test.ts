import { describe, expect, it } from "vitest";
import {
  CHUNK_MAX_CHARS,
  CHUNK_MIN_CHARS,
  CHUNK_OVERLAP_CHARS,
  chunkArchiveText,
  contextHeader,
  semNumeros,
  type ChunkSource,
} from "../../src/domain/rag/chunk.js";

const base: ChunkSource = {
  kind: "document",
  type: "relatorio_medico",
  title: "Consulta de cardiologia",
  date: "2026-03-10",
  doctor_name: "Dra. Ficticia Exemplo",
  specialty: "cardiologia",
  summary_pt: "Resumo curto.",
  body: "Texto.",
};

const paragrafo = (n: number, tam: number) =>
  `P${n} ` + Array.from({ length: Math.ceil(tam / 6) }, (_, i) => `pal${i}`).join(" ");

describe("contextHeader", () => {
  it("leva título, data, médico, especialidade e tipo", () => {
    expect(contextHeader(base)).toBe(
      [
        "Título: Consulta de cardiologia",
        "Data: 2026-03-10",
        "Médico: Dra. Ficticia Exemplo",
        "Especialidade: cardiologia",
        "Tipo: relatorio_medico",
      ].join("\n"),
    );
  });

  it("omite o que não existe", () => {
    expect(
      contextHeader({ ...base, doctor_name: null, specialty: null, title: null, type: "nota" }),
    ).toBe("Data: 2026-03-10\nTipo: nota");
  });
});

describe("chunkArchiveText: notas", () => {
  it("uma nota é um só pedaço, mesmo comprida, com cabeçalho", () => {
    const body = Array.from({ length: 5 }, (_, i) => paragrafo(i, 1500)).join("\n\n");
    const c = chunkArchiveText({ ...base, kind: "note", type: "nota", body });
    expect(c).toHaveLength(1);
    expect(c[0]).toBe(`${contextHeader({ ...base, type: "nota" })}\n\n${body}`);
  });
});

describe("chunkArchiveText: análises", () => {
  it("só título e resumo, nunca o corpo (valores)", () => {
    const c = chunkArchiveText({
      ...base,
      type: "analises",
      summary_pt: "Análises de rotina sem alterações relevantes.",
      body: "Colesterol LDL 187 mg/dL\nGlicemia 99 mg/dL",
    });
    expect(c).toHaveLength(1);
    expect(c[0]).toContain("Análises de rotina sem alterações relevantes.");
    expect(c[0]).toContain("Título: Consulta de cardiologia");
    expect(c[0]).not.toContain("187");
    expect(c[0]).not.toContain("Glicemia");
  });

  it("sem resumo, fica só o cabeçalho (ainda se encontra pelo título)", () => {
    const c = chunkArchiveText({ ...base, type: "analises", summary_pt: null, body: "LDL 187" });
    expect(c).toEqual([contextHeader({ ...base, type: "analises" })]);
  });
});

describe("chunkArchiveText: relatórios e cartas", () => {
  it("texto curto: um só pedaço", () => {
    const c = chunkArchiveText({ ...base, body: "Doente estável.\n\nSem queixas." });
    expect(c).toEqual([`${contextHeader(base)}\n\nDoente estável.\n\nSem queixas.`]);
  });

  it("parte por parágrafos em pedaços de 300 a 500 tokens (cerca de 1200 a 2000 caracteres)", () => {
    const body = Array.from({ length: 12 }, (_, i) => paragrafo(i, 700)).join("\n\n");
    const c = chunkArchiveText({ ...base, body });
    expect(c.length).toBeGreaterThan(2);
    const header = contextHeader(base);
    c.forEach((p, i) => {
      expect(p.startsWith(`${header}\n\n`)).toBe(true);
      const corpo = p.slice(header.length + 2);
      expect(corpo.length).toBeLessThanOrEqual(CHUNK_MAX_CHARS + CHUNK_OVERLAP_CHARS);
      if (i < c.length - 1) expect(corpo.length).toBeGreaterThanOrEqual(CHUNK_MIN_CHARS);
    });
  });

  it("há sobreposição pequena entre pedaços consecutivos", () => {
    const body = Array.from({ length: 10 }, (_, i) => paragrafo(i, 900)).join("\n\n");
    const header = contextHeader(base);
    const c = chunkArchiveText({ ...base, body }).map((p) => p.slice(header.length + 2));
    for (let i = 1; i < c.length; i++) {
      const cauda = c[i - 1]!.slice(-CHUNK_OVERLAP_CHARS).trim();
      const palavras = cauda.split(/\s+/).slice(-3).join(" ");
      expect(c[i]!.slice(0, CHUNK_OVERLAP_CHARS + 80)).toContain(palavras);
    }
  });

  it("não perde texto: todo o corpo aparece nos pedaços, pela ordem", () => {
    const body = Array.from({ length: 9 }, (_, i) => paragrafo(i, 800)).join("\n\n");
    const header = contextHeader(base);
    const c = chunkArchiveText({ ...base, body }).map((p) => p.slice(header.length + 2));
    for (let i = 0; i < 9; i++) expect(c.some((p) => p.includes(`P${i} `))).toBe(true);
    expect(c.at(-1)).toContain("pal" + (Math.ceil(800 / 6) - 1));
  });

  it("um parágrafo gigante parte-se por frases/palavras, sem passar o máximo", () => {
    const body = Array.from({ length: 400 }, (_, i) => `Frase número ${i} do relatório.`).join(" ");
    const header = contextHeader(base);
    const c = chunkArchiveText({ ...base, body });
    expect(c.length).toBeGreaterThan(3);
    for (const p of c) {
      expect(p.length - header.length - 2).toBeLessThanOrEqual(
        CHUNK_MAX_CHARS + CHUNK_OVERLAP_CHARS,
      );
    }
  });

  it("uma palavra comprida sem espaços também se parte", () => {
    const c = chunkArchiveText({ ...base, body: "x".repeat(CHUNK_MAX_CHARS * 3) });
    expect(c.length).toBeGreaterThanOrEqual(3);
  });

  it("um título de secção abre um pedaço novo se o anterior já tem o mínimo", () => {
    const sec1 = `# Anamnese\n\n${paragrafo(1, 1500)}`;
    const sec2 = `# Conclusão\n\n${paragrafo(2, 1500)}`;
    const header = contextHeader(base);
    const c = chunkArchiveText({ ...base, body: `${sec1}\n\n${sec2}` }).map((p) =>
      p.slice(header.length + 2),
    );
    expect(c.length).toBeGreaterThanOrEqual(2);
    const i = c.findIndex((p) => p.includes("# Conclusão"));
    expect(i).toBeGreaterThan(0);
    expect(c[i - 1]).not.toContain("# Conclusão");
    expect(c[i]).not.toContain("# Anamnese");
  });

  it("corpo vazio: fica o resumo (ou só o cabeçalho)", () => {
    expect(chunkArchiveText({ ...base, body: "  \n " })).toEqual([
      `${contextHeader(base)}\n\nResumo curto.`,
    ]);
    expect(chunkArchiveText({ ...base, body: "", summary_pt: null })).toEqual([
      contextHeader(base),
    ]);
  });

  it("é determinístico", () => {
    const body = Array.from({ length: 8 }, (_, i) => paragrafo(i, 900)).join("\n\n");
    expect(chunkArchiveText({ ...base, body })).toEqual(chunkArchiveText({ ...base, body }));
  });
});

describe("semNumeros (resumo das análises)", () => {
  it.each([
    ["LDL 187 mg/dL elevado.", "LDL elevado."],
    ["Glicose 5,4 mmol/L e HbA1c 5.6 %.", "Glicose e HbA1c."],
    [
      "Colesterol total 210 mg/dl (ref. 0-200) acima do limite.",
      "Colesterol total (ref. -) acima do limite.",
    ],
    ["Tensão 120/80 mmHg.", "Tensão /."],
    ["Vitamina B12 e D3 sem alterações.", "Vitamina B12 e D3 sem alterações."],
    [
      "Dois resultados fora do intervalo: 3 pacientes.",
      "Dois resultados fora do intervalo: pacientes.",
    ],
    ["Rotina sem alterações.", "Rotina sem alterações."],
  ])("%s", (entrada, saida) => {
    expect(semNumeros(entrada)).toBe(saida);
  });

  it("o pedaço das análises nunca leva dígitos do resumo", () => {
    const [p] = chunkArchiveText({
      ...base,
      type: "analises",
      date: null,
      title: "Análises",
      summary_pt: "LDL 187 mg/dL, glicose 99 mg/dL, PCR 3,2 mg/L.",
      body: "LDL 187",
    });
    expect(p).not.toMatch(/\d/);
    expect(p).toContain("LDL");
  });
});
