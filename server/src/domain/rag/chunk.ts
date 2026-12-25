// Pedaços do arquivo para os embeddings (ADR 0005, "Desenho proposto para o passo 2").
// Função pura: uma nota é um pedaço; análises dão um pedaço com título e resumo (os valores vêm
// por SQL, nunca do RAG); relatórios e cartas partem-se por secção ou parágrafo.
// Cada pedaço leva um cabeçalho de contexto (título, data, médico, especialidade, tipo).

/** Aproximação de tokens por caracteres (cerca de 4 por token em português). */
export const CHUNK_MIN_CHARS = 1200; // ~300 tokens
export const CHUNK_MAX_CHARS = 2000; // ~500 tokens
export const CHUNK_OVERLAP_CHARS = 200; // ~50 tokens

export interface ChunkSource {
  kind: "document" | "note";
  /** Tipo do catálogo: 'nota' ou o tipo do documento (analises, relatorio_medico, ...). */
  type: string | null;
  title: string | null;
  /** YYYY-MM-DD */
  date: string | null;
  doctor_name: string | null;
  specialty: string | null;
  summary_pt: string | null;
  body: string;
}

export function contextHeader(s: ChunkSource): string {
  const linhas: [string, string | null][] = [
    ["Título", s.title],
    ["Data", s.date],
    ["Médico", s.doctor_name],
    ["Especialidade", s.specialty],
    ["Tipo", s.type],
  ];
  return linhas
    .filter(([, v]) => v !== null && v.trim() !== "")
    .map(([k, v]) => `${k}: ${v!.trim()}`)
    .join("\n");
}

const comCabecalho = (header: string, corpo: string): string =>
  corpo === "" ? header : `${header}\n\n${corpo}`;

/**
 * Tira os valores numéricos de um resumo de análises (números, com ou sem unidade): o pedaço
 * serve para encontrar o documento, os valores vêm sempre de SQL (QR5). Sem números, os resumos
 * que sobram ficam legíveis ("LDL elevado", "sem alterações").
 */
export function semNumeros(texto: string): string {
  return texto
    .replace(
      /(?<![\p{L}\d])\d+(?:[.,]\d+)*(?:\s?(?:%|(?:[mnµμup]?g|[mnµμ]?mol|[mµ]?l|dl|ui|iu|mmhg|bpm|cm|mm)(?:\/[\p{L}\d]+)?(?![\p{L}])))?/giu,
      "",
    )
    .replace(/\(\s*[-–]?\s*\)/g, "")
    .replace(/[ \t]+([.,;:)])/g, "$1")
    .replace(/[ \t]{2,}/g, " ")
    .trim();
}

export function chunkArchiveText(s: ChunkSource): string[] {
  const header = contextHeader(s);
  const resumo = (s.summary_pt ?? "").trim();
  if (s.kind === "note") {
    const nota = s.body.trim();
    return nota === "" ? [] : [comCabecalho(header, nota)];
  }
  // Análises: só o resumo. O corpo tem os valores, que se consultam por SQL.
  if (s.type?.toLowerCase() === "analises") return [comCabecalho(header, semNumeros(resumo))];
  const corpo = s.body.trim();
  if (corpo === "") return [comCabecalho(header, resumo)];
  return partir(corpo).map((p) => comCabecalho(header, p));
}

const ehTitulo = (u: string): boolean => /^#{1,6}\s/.test(u);

/** Parte um texto em pedaços de MIN a MAX caracteres, com sobreposição, sem cortar palavras. */
function partir(texto: string): string[] {
  const unidades = texto
    .split(/\n\s*\n/)
    .map((u) => u.trim())
    .filter((u) => u !== "")
    .flatMap(partirUnidade);
  const pedacos: string[] = [];
  let atual = ""; // começa com a sobreposição do pedaço anterior
  let temNovo = false; // já tem texto além da sobreposição
  for (const u of unidades) {
    if (temNovo) {
      const cabe = atual.length + 2 + u.length <= CHUNK_MAX_CHARS;
      const novaSecao = ehTitulo(u) && atual.length >= CHUNK_MIN_CHARS;
      if (!cabe || novaSecao) {
        pedacos.push(atual);
        atual = cauda(atual);
      }
    }
    atual = atual === "" ? u : `${atual}\n\n${u}`;
    temNovo = true;
  }
  if (temNovo) pedacos.push(atual);
  return pedacos;
}

/** Os últimos ~200 caracteres, começando numa palavra inteira. */
function cauda(texto: string): string {
  if (texto.length <= CHUNK_OVERLAP_CHARS) return "";
  const t = texto.slice(-CHUNK_OVERLAP_CHARS);
  const espaco = t.search(/\s/);
  return espaco === -1 ? "" : t.slice(espaco + 1).trim();
}

// Uma unidade cabe sempre depois da sobreposição e do separador sem passar o máximo.
const UNIDADE_MAX = CHUNK_MAX_CHARS - CHUNK_OVERLAP_CHARS - 2;

/** Um parágrafo maior do que o máximo parte-se por frases e, em último caso, por palavras. */
function partirUnidade(u: string): string[] {
  if (u.length <= UNIDADE_MAX) return [u];
  const pedacos: string[] = [];
  let atual = "";
  for (const frase of u.split(/(?<=[.!?])\s+/)) {
    for (const parte of partirPalavras(frase)) {
      if (atual !== "" && atual.length + 1 + parte.length > UNIDADE_MAX) {
        pedacos.push(atual);
        atual = "";
      }
      atual = atual === "" ? parte : `${atual} ${parte}`;
    }
  }
  if (atual !== "") pedacos.push(atual);
  return pedacos;
}

function partirPalavras(t: string): string[] {
  if (t.length <= UNIDADE_MAX) return [t];
  const partes: string[] = [];
  let atual = "";
  for (const palavra of t.split(/\s+/)) {
    for (let i = 0; i < palavra.length; i += UNIDADE_MAX) {
      const p = palavra.slice(i, i + UNIDADE_MAX);
      if (atual !== "" && atual.length + 1 + p.length > UNIDADE_MAX) {
        partes.push(atual);
        atual = "";
      }
      atual = atual === "" ? p : `${atual} ${p}`;
    }
  }
  if (atual !== "") partes.push(atual);
  return partes;
}
