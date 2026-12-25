// Leitura do arquivo: pesquisa por texto, lista de documentos e notas, documento e ligação ao original.
// Só leitura (excepto sistema.search_miss, telemetria de pesquisas sem resultado). Números vêm de SQL.
import { z } from "zod";
import type { Db, Queryable } from "../db/db.js";
import type { OriginalStore } from "../store/original-store.js";
import { StoreError } from "../store/original-store.js";
import { EmbeddingsError, type Embedder } from "../embeddings/embedder.js";
import { embedWithTimeout } from "../embeddings/index.js";
import { errorCode, log } from "../log.js";
import { fitToBudget } from "./budget.js";
import { DomainError } from "./errors.js";
import { findMarker, normalizeName } from "./markers/dictionary.js";
import { semNumeros } from "./rag/chunk.js";

export const SEARCH_MAX_LIMIT = 10;
/** Tamanho de cada bloco de texto de get_document. */
export const TEXT_PAGE_CHARS = 8000;

const data = (descricao: string) => z.iso.date().optional().describe(descricao);
const textoOpcional = (descricao: string) =>
  z.string().trim().min(1).optional().describe(descricao);

const intervaloOk = (v: { from?: string | undefined; to?: string | undefined }) =>
  !v.from || !v.to || v.from <= v.to;
const intervaloMsg = { message: "from tem de ser anterior ou igual a to", path: ["to"] };

export const searchArchiveInput = z
  .strictObject({
    query: z
      .string()
      .trim()
      .min(1, "a pesquisa não pode estar vazia")
      .max(300)
      .describe(
        "Texto a procurar (palavras, siglas como hs-CRP, frases entre aspas). Ignora acentos e maiúsculas.",
      ),
    type: textoOpcional(
      "Tipo: 'nota' para notas, ou o tipo do documento (analises, relatorio_medico, receita, exame_imagem, outro).",
    ),
    from: data("Data do documento ou da nota a partir de, YYYY-MM-DD."),
    to: data("Data do documento ou da nota até, YYYY-MM-DD."),
    doctor: textoOpcional("Parte do nome do médico (ex.: Cardio)."),
    specialty: textoOpcional("Especialidade (ex.: cardiologia)."),
    limit: z
      .number()
      .int()
      .min(1)
      .max(SEARCH_MAX_LIMIT)
      .default(SEARCH_MAX_LIMIT)
      .describe("Número máximo de resultados (1 a 10). Omissão: 10."),
  })
  .refine(intervaloOk, intervaloMsg);

export const listDocumentsInput = z
  .strictObject({
    status: z
      .enum(["unread", "pending", "confirmed", "rejected", "read_error"])
      .optional()
      .describe("Estado do documento. As notas não têm estado."),
    type: textoOpcional(
      "Tipo: 'nota' ou o tipo do documento (analises, relatorio_medico, receita, exame_imagem, outro).",
    ),
    from: data("Data a partir de, YYYY-MM-DD."),
    to: data("Data até, YYYY-MM-DD."),
  })
  .refine(intervaloOk, intervaloMsg);

export const getDocumentInput = z.strictObject({
  id: z.uuid().describe("Id do documento ou da nota (vem de search_archive ou list_documents)."),
  page: z
    .number()
    .int()
    .min(1)
    .default(1)
    .describe("Bloco de texto (de 8 000 caracteres). Omissão: 1."),
});

export const getDocumentLinkInput = z.strictObject({
  id: z.uuid().describe("Id do documento (vem de search_archive ou list_documents)."),
});

// Documentos e notas numa só forma. Datas: a do documento, ou a de receção/criação em Lisboa.
// As páginas secundárias de um lote ficam de fora (a principal mostra o número de páginas).
// Exportado para a indexação do RAG reutilizar o mesmo catálogo.
export const CATALOGO = `
  cat as (
    select d.id, 'document'::text as kind, ds.doc_type as type,
           coalesce(ds.doc_date, (d.received_at at time zone 'Europe/Lisbon')::date) as day,
           ds.status, ds.lab, dr.name as doctor_name,
           coalesce(ds.specialty, dr.specialty) as specialty,
           d.filename,
           coalesce(ds.page_count, 1 + (select count(*) from arquivo.document s
                                         where s.batch_primary_id = d.id))::int as page_count
      from arquivo.document d
      left join factos.document_status ds on ds.document_id = d.id
      left join factos.doctor dr on dr.id = ds.doctor_id
     where d.batch_primary_id is null
    union all
    select n.id, 'note', 'nota', (n.created_at at time zone 'Europe/Lisbon')::date,
           null, null, dr.name, dr.specialty, null, 1
      from arquivo.note n
      left join factos.doctor dr on dr.id = n.doctor_id
  )`;

interface Filtros {
  type?: string | undefined;
  status?: string | undefined;
  from?: string | undefined;
  to?: string | undefined;
  doctor?: string | undefined;
  specialty?: string | undefined;
}

const aLike = (s: string) => `%${s.replace(/[\\%_]/g, "\\$&")}%`;

function where(f: Filtros, params: unknown[]): string {
  const cond: string[] = [];
  const p = (v: unknown) => {
    params.push(v);
    return `$${params.length}`;
  };
  if (f.type) {
    cond.push(`lower(cat.type) = lower(${p(f.type)})`);
  }
  if (f.status) cond.push(`cat.status = ${p(f.status)}`);
  if (f.from) cond.push(`cat.day >= ${p(f.from)}::date`);
  if (f.to) cond.push(`cat.day <= ${p(f.to)}::date`);
  if (f.doctor) {
    cond.push(
      `arquivo.f_unaccent(lower(cat.doctor_name)) like arquivo.f_unaccent(lower(${p(aLike(f.doctor))}))`,
    );
  }
  if (f.specialty) {
    cond.push(
      `arquivo.f_unaccent(lower(cat.specialty)) like arquivo.f_unaccent(lower(${p(aLike(f.specialty))}))`,
    );
  }
  return cond.length > 0 ? ` and ${cond.join(" and ")}` : "";
}

export function originLabel(r: {
  kind: string;
  lab: string | null;
  doctor_name: string | null;
  specialty: string | null;
}): string {
  if (r.kind === "note") {
    return r.doctor_name
      ? `nota criada na conversa (sobre ${r.doctor_name})`
      : "nota criada na conversa";
  }
  if (r.doctor_name) return r.specialty ? `${r.doctor_name} (${r.specialty})` : r.doctor_name;
  if (r.lab) return r.lab;
  if (r.specialty) return r.specialty;
  return "documento sem origem identificada";
}

// ---------- pesquisa ----------

export interface SearchHit {
  id: string;
  kind: "document" | "note";
  title: string;
  date: string;
  type: string | null;
  origin: string;
  status: string | null;
  snippet: string;
  /**
   * texto: excerto do documento; resumo: resumo gerado pela AI (o termo não está no texto);
   * pedaço: o documento veio da pesquisa por significado e o excerto é o pedaço mais próximo.
   */
  snippet_source: "texto" | "resumo" | "pedaço";
  /**
   * texto: o documento veio do ramo de texto (também quando os dois ramos o trouxeram);
   * significado: só o ramo vetorial o trouxe, é uma correspondência aproximada.
   */
  via: "texto" | "significado";
}

export interface SearchResult {
  query: string;
  /** all: todos os termos presentes; any: nenhum documento tinha todos, vieram os que têm algum. */
  match: "all" | "any";
  /** text: só pesquisa por texto; hybrid: texto e significado (RAG) fundidos por RRF. */
  retrieval: "text" | "hybrid";
  count: number;
  results: SearchHit[];
}

export interface SearchDeps {
  /** Embedder da pergunta; só vem com RAG_ENABLED=true. Sem ele a pesquisa é só por texto. */
  embedder?: Embedder | undefined;
  /** Tempo máximo do embedding da pergunta (omissão 2 s); ao fim disto a pesquisa fica por texto. */
  timeoutMs?: number | undefined;
  /** Distância de cosseno máxima para um documento que só o ramo vetorial trouxe; sem valor, nenhuma. */
  maxDistance?: number | undefined;
  /** Só para testes: documentos do ramo de texto que entram na fusão (omissão: TEXT_CANDIDATES). */
  textCandidates?: number | undefined;
  /**
   * Só para a avaliação: recebe, por documento devolvido, a distância do melhor pedaço (null se não
   * tem) e se veio do texto. Nunca vai na resposta da ferramenta.
   */
  debug?: { hits: { id: string; dist: number | null; in_text: boolean }[] } | undefined;
}

export const QUERY_TIMEOUT_MS = 2000;

/** Constante do Reciprocal Rank Fusion e número de pedaços do ramo vetorial (ADR 0005). */
export const RRF_K = 60;
export const VECTOR_CHUNKS = 50;
/** Documentos do ramo de texto que entram na fusão. */
const TEXT_CANDIDATES = 50;

interface HitRow {
  id: string;
  kind: "document" | "note";
  type: string | null;
  date: string;
  status: string | null;
  lab: string | null;
  doctor_name: string | null;
  specialty: string | null;
  filename: string | null;
  title: string | null;
  body: string;
  summary_pt: string | null;
  h_raw: string;
  h_ua: string;
  h_simple: string;
  /** Só na pesquisa híbrida: o documento tem correspondência de texto; e o melhor pedaço. */
  in_text?: boolean;
  chunk?: string | null;
  /** Distância de cosseno do melhor pedaço (só na híbrida; null se o documento não tem pedaço). */
  dist?: number | null;
}

const HL = "StartSel=«, StopSel=», MaxWords=35, MinWords=15, MaxFragments=2, FragmentDelimiter= … ";
const MARCA = "«";
const PREFIXO_RESUMO = "Resumo (gerado a partir do documento): ";

/**
 * Sinónimos só para a pesquisa no arquivo (o texto pode estar noutra língua): palavra do
 * utilizador -> termos que aparecem nos documentos. Soma-se o que o dicionário de marcadores sabe.
 */
const ALIASES: Readonly<Record<string, readonly string[]>> = {
  pcr: ["crp", "hs crp", "proteina c reativa", "c reactive protein"],
  cardiologista: ["cardiologia", "cardiology", "cardiologist"],
  cardiologia: ["cardiology", "cardiologist"],
  tensao: ["tensao arterial", "pressao arterial", "blood pressure"],
  colesterol: ["cholesterol"],
  glicose: ["glucose", "glicemia"],
  analises: ["analise", "laboratory", "exames"],
};

interface Termos {
  /** Cada grupo é um termo do utilizador com os seus sinónimos (OU dentro do grupo). */
  grupos: string[][];
  negados: string[];
}

/** Termos do texto livre: frases entre aspas, -excluídos, "or" ignorado; sinónimos por grupo. */
export function termosDaPesquisa(query: string): Termos {
  const grupos: string[][] = [];
  const negados: string[] = [];
  for (const tok of query.match(/-?"[^"]*"|-?\S+/g) ?? []) {
    const neg = tok.startsWith("-") && tok.length > 1;
    const limpo = (neg ? tok.slice(1) : tok).replace(/"/g, " ").trim();
    if (!limpo || (!neg && limpo.toLowerCase() === "or")) continue;
    if (neg) {
      negados.push(limpo);
      continue;
    }
    const frase = tok.startsWith('"');
    const grupo = [frase ? `"${limpo}"` : limpo];
    if (!frase) {
      const n = normalizeName(limpo);
      const extra = new Set<string>(ALIASES[n] ?? []);
      const m = findMarker(limpo);
      if (m) {
        for (const nome of [m.key.replaceAll("_", " "), m.name_pt, ...m.synonyms]) extra.add(nome);
      }
      for (const e of extra) {
        if (normalizeName(e) !== n) grupo.push(e.includes(" ") ? `"${e}"` : e);
      }
    }
    grupos.push(grupo);
  }
  return { grupos, negados };
}

/** Expressão SQL de tsquery para os termos: E ou OU entre grupos; os negados são sempre excluídos. */
function tsqueryExpr(
  cfg: "portuguese" | "simple",
  t: Termos,
  modo: "all" | "any",
  semAcentos: boolean,
  params: unknown[],
): string {
  const p = (v: string) => {
    params.push(v);
    const ph = `$${params.length}`;
    return `websearch_to_tsquery('${cfg}', ${semAcentos ? `arquivo.f_unaccent(${ph})` : ph})`;
  };
  const grupos = t.grupos.map((g) => `(${g.map(p).join(" || ")})`);
  let expr = grupos.join(modo === "all" ? " && " : " || ");
  for (const n of t.negados) expr = `(${expr}) && !!(${p(n)})`;
  return `(${expr})`;
}

async function procurar(
  db: Queryable,
  input: z.output<typeof searchArchiveInput>,
  termos: Termos,
  modo: "all" | "any",
): Promise<HitRow[]> {
  const params: unknown[] = [];
  const pt = tsqueryExpr("portuguese", termos, modo, true, params);
  const sp = tsqueryExpr("simple", termos, modo, true, params);
  const ptRaw = tsqueryExpr("portuguese", termos, modo, false, params);
  const filtros = where(input, params);
  params.push(input.limit);
  const r = await db.query<HitRow>(
    `with ${CATALOGO},
     q as (select ${pt} as pt, ${sp} as sp),
     hit as (
       select cat.id, cat.kind, cat.type, to_char(cat.day, 'YYYY-MM-DD') as date, cat.status,
              cat.lab, cat.doctor_name, cat.specialty, cat.filename,
              a.title, a.body, a.summary_pt,
              greatest(ts_rank(a.tsv, q.pt), ts_rank(a.tsv_simple, q.sp)) as rank, cat.day
         from arquivo.archive_text a
         join cat on cat.id = coalesce(a.document_id, a.note_id)
         cross join q
        where (a.tsv @@ q.pt or a.tsv_simple @@ q.sp)
          and not exists (
            select 1 from arquivo.archive_text b
             where coalesce(b.document_id, b.note_id) = coalesce(a.document_id, a.note_id)
               and (b.created_at, b.id) > (a.created_at, a.id))
          ${filtros}
        order by rank desc, cat.day desc, cat.kind, a.title, cat.id
        limit $${params.length}
     )
     select hit.id, hit.kind, hit.type, hit.date, hit.status, hit.lab, hit.doctor_name,
            hit.specialty, hit.filename, hit.title, hit.body, hit.summary_pt,
            ts_headline('portuguese', hit.body, ${ptRaw}, '${HL}') as h_raw,
            ts_headline('portuguese', arquivo.f_unaccent(hit.body), q.pt, '${HL}') as h_ua,
            ts_headline('simple', arquivo.f_unaccent(hit.body), q.sp, '${HL}') as h_simple
       from hit cross join q
      order by hit.rank desc, hit.day desc, hit.kind, hit.title, hit.id`,
    params,
  );
  return r.rows;
}

/**
 * Pesquisa híbrida numa só query: ranking de texto (por documento, 50 melhores) e ranking vetorial
 * (distância de cosseno aos pedaços do modelo atual, 50 melhores pedaços, o melhor por documento),
 * fundidos por RRF com k=60. Só conta o texto mais recente de cada documento ou nota. Os mesmos
 * filtros aplicam-se aos dois ramos. Desempate igual ao do texto: data, tipo, título, id.
 */
async function procurarHibrido(
  db: Queryable,
  input: z.output<typeof searchArchiveInput>,
  termos: Termos,
  modo: "all" | "any",
  embedder: Embedder,
  vetor: number[],
  maxDistance: number | undefined,
  textCandidates: number = TEXT_CANDIDATES,
): Promise<HitRow[]> {
  const params: unknown[] = [];
  const pt = tsqueryExpr("portuguese", termos, modo, true, params);
  const sp = tsqueryExpr("simple", termos, modo, true, params);
  const ptRaw = tsqueryExpr("portuguese", termos, modo, false, params);
  const filtros = where(input, params);
  // Termos com "-" excluem também no ramo vetorial (o significado não pode trazer o que se excluiu).
  const excluidos = termos.negados
    .map((n) => {
      params.push(n);
      const ph = `arquivo.f_unaccent($${params.length})`;
      return `and not (a.tsv @@ websearch_to_tsquery('portuguese', ${ph})
                  or a.tsv_simple @@ websearch_to_tsquery('simple', ${ph}))`;
    })
    .join("\n          ");
  params.push(`[${vetor.join(",")}]`);
  const pVetor = `$${params.length}`;
  params.push(embedder.model);
  const pModelo = `$${params.length}`;
  params.push(input.limit);
  const pLimite = `$${params.length}`;
  // Documentos que só o ramo vetorial trouxe têm de estar perto; os do texto ficam sempre.
  let limiar = "";
  if (maxDistance !== undefined) {
    params.push(maxDistance);
    limiar = `where t.id is not null or v.dist <= $${params.length}::float8`;
  }
  const maisRecente = (a: string) => `not exists (
              select 1 from arquivo.archive_text b
               where coalesce(b.document_id, b.note_id) = coalesce(${a}.document_id, ${a}.note_id)
                 and (b.created_at, b.id) > (${a}.created_at, ${a}.id))`;
  const r = await db.query<HitRow>(
    `with ${CATALOGO},
     q as (select ${pt} as pt, ${sp} as sp),
     texto as (
       select cat.id,
              row_number() over (order by greatest(ts_rank(a.tsv, q.pt), ts_rank(a.tsv_simple, q.sp)) desc,
                                          cat.day desc, cat.kind, a.title, cat.id) as pos
         from arquivo.archive_text a
         join cat on cat.id = coalesce(a.document_id, a.note_id)
         cross join q
        where (a.tsv @@ q.pt or a.tsv_simple @@ q.sp)
          and ${maisRecente("a")}
          ${filtros}
        order by pos
        limit ${Math.max(1, Math.trunc(textCandidates))}
     ),
     pedacos as (
       select cat.id, c.content, c.ordinal, c.embedding <=> ${pVetor}::vector as dist,
              cat.day, cat.kind, a.title
         from derivados.archive_chunk c
         join arquivo.archive_text a on a.id = c.archive_text_id
         join cat on cat.id = coalesce(c.document_id, c.note_id)
        where c.model = ${pModelo}
          and ${maisRecente("a")}
          ${excluidos}
          ${filtros}
        order by dist, cat.day desc, cat.kind, a.title, cat.id, c.ordinal
        limit ${VECTOR_CHUNKS}
     ),
     melhor as (
       select distinct on (id) id, content, dist, day, kind, title
         from pedacos
        order by id, dist, ordinal
     ),
     vetorial as (
       select id, content, dist, row_number() over (order by dist, day desc, kind, title, id) as pos from melhor
     ),
     fundido as (
       select coalesce(t.id, v.id) as id,
              coalesce(1.0 / (${RRF_K} + t.pos), 0) + coalesce(1.0 / (${RRF_K} + v.pos), 0) as score,
              (t.id is not null) as in_text, v.content as chunk, v.dist::float8 as dist
         from texto t full join vetorial v on v.id = t.id
         ${limiar}
     ),
     hit as (
       select cat.id, cat.kind, cat.type, to_char(cat.day, 'YYYY-MM-DD') as date, cat.status,
              cat.lab, cat.doctor_name, cat.specialty, cat.filename,
              a.title, a.body, a.summary_pt, f.score,
              -- a correspondência de texto vê-se no texto final, não na posição no top do ramo de texto
              (f.in_text or exists (
                select 1 from q where a.tsv @@ q.pt or a.tsv_simple @@ q.sp)) as in_text,
              f.chunk, f.dist, cat.day
         from fundido f
         join cat on cat.id = f.id
         join arquivo.archive_text a on a.id = (
           select l.id from arquivo.archive_text l
            where coalesce(l.document_id, l.note_id) = cat.id
            order by l.created_at desc, l.id desc limit 1)
        order by f.score desc, cat.day desc, cat.kind, a.title, cat.id
        limit ${pLimite}
     )
     select hit.id, hit.kind, hit.type, hit.date, hit.status, hit.lab, hit.doctor_name,
            hit.specialty, hit.filename, hit.title, hit.body, hit.summary_pt,
            hit.in_text, hit.chunk, hit.dist,
            ts_headline('portuguese', hit.body, ${ptRaw}, '${HL}') as h_raw,
            ts_headline('portuguese', arquivo.f_unaccent(hit.body), q.pt, '${HL}') as h_ua,
            ts_headline('simple', arquivo.f_unaccent(hit.body), q.sp, '${HL}') as h_simple
       from hit cross join q
      order by hit.score desc, hit.day desc, hit.kind, hit.title, hit.id`,
    params,
  );
  return r.rows;
}

/** Corpo de um pedaço (depois do cabeçalho de contexto, separado por linha em branco); '' se só tem cabeçalho. */
function corpoDoPedaco(chunk: string): string {
  const i = chunk.indexOf("\n\n");
  return i >= 0 ? chunk.slice(i + 2).trim() : "";
}

const cortar = (t: string): string => (t.length > 240 ? `${t.slice(0, 240)} …` : t);

/**
 * Excerto de um documento que só veio do ramo vetorial. O resumo gerado pela AI mantém a origem
 * (snippet_source "resumo", com prefixo): é o caso das análises, cujo único pedaço é o resumo, e
 * dos pedaços que só têm cabeçalho. Nunca se devolve o cabeçalho.
 */
function excertoDoVetor(
  r: HitRow,
  chunk: string,
): { snippet: string; source: SearchHit["snippet_source"] } {
  const corpo = corpoDoPedaco(chunk);
  const resumo = r.summary_pt?.trim() ?? "";
  if (corpo !== "" && !(resumo !== "" && corpo === resumo)) {
    return { snippet: cortar(corpo), source: "pedaço" };
  }
  if (resumo !== "") return { snippet: PREFIXO_RESUMO + cortar(resumo), source: "resumo" };
  return { snippet: r.title ?? r.filename ?? "Sem título", source: "texto" };
}

/**
 * QR5: os valores das análises vêm de SQL (get_labs), nunca da pesquisa; e de um documento
 * rejeitado não sai nenhum valor lido pela AI. Nesses casos o excerto vai sem números.
 */
function excerto(r: HitRow): { snippet: string; source: SearchHit["snippet_source"] } {
  const e = excertoBruto(r);
  if (r.type?.toLowerCase() !== "analises" && r.status !== "rejected") return e;
  return { ...e, snippet: semNumeros(e.snippet).replace(/«\s*»/g, "").trim() };
}

function excertoBruto(r: HitRow): { snippet: string; source: SearchHit["snippet_source"] } {
  if (r.in_text === false && r.chunk) return excertoDoVetor(r, r.chunk);
  for (const h of [r.h_raw, r.h_ua, r.h_simple]) {
    if (h.includes(MARCA)) return { snippet: h, source: "texto" };
  }
  // O termo só aparece no título, no resumo ou nas etiquetas: o resumo é da AI, diz-se.
  if (r.summary_pt) {
    const base = r.summary_pt.length > 240 ? `${r.summary_pt.slice(0, 240)} …` : r.summary_pt;
    return { snippet: PREFIXO_RESUMO + base, source: "resumo" };
  }
  return { snippet: r.body.length > 240 ? `${r.body.slice(0, 240)} …` : r.body, source: "texto" };
}

/**
 * Tira os termos que são palavras vazias em português (o, que, a, sobre...): a lista é a do
 * próprio dicionário do Postgres, sem lista à mão. Sem elas, o lado `simple` (que não tem lista)
 * não casaria com quase tudo. Frases entre aspas ficam; se só houver palavras vazias, ficam todas.
 */
async function semPalavrasVazias(db: Queryable, t: Termos): Promise<Termos> {
  const palavras = t.grupos.filter((g) => !g[0]?.startsWith('"')).map((g) => g[0] as string);
  if (palavras.length === 0) return t;
  const r = await db.query<{ w: string; vazia: boolean }>(
    `select w, coalesce(ts_lexize('portuguese_stem', arquivo.f_unaccent(lower(w))) = '{}', false) as vazia
       from unnest($1::text[]) as w`,
    [palavras],
  );
  const vazias = new Set(r.rows.filter((x) => x.vazia).map((x) => x.w));
  const grupos = t.grupos.filter((g) => !vazias.has(g[0] as string));
  return grupos.length === 0 ? t : { ...t, grupos };
}

/**
 * Vetor da pergunta, se a pesquisa híbrida estiver disponível: há embedder e há pedaços do seu
 * modelo. Uma falha do embedder regista só um código e devolve undefined (a pesquisa fica por texto).
 */
/** A pergunta para o embedding: sem os termos excluídos (-x) e sem aspas (o texto natural). */
export function textoParaEmbedding(query: string): string {
  const termos = (query.match(/-?"[^"]*"|-?\S+/g) ?? [])
    .filter((t) => !(t.startsWith("-") && t.length > 1))
    .map((t) => t.replace(/"/g, " ").trim())
    .filter((t) => t !== "");
  return termos.length > 0 ? termos.join(" ") : query;
}

async function vetorDaPergunta(
  db: Queryable,
  deps: SearchDeps,
  query: string,
): Promise<number[] | undefined> {
  const embedder = deps.embedder;
  if (!embedder) return undefined;
  try {
    const tem = await db.query("select 1 from derivados.archive_chunk where model = $1 limit 1", [
      embedder.model,
    ]);
    if (!tem.rowCount) return undefined;
    const v = (
      await embedWithTimeout(
        embedder,
        [textoParaEmbedding(query)],
        "query",
        deps.timeoutMs ?? QUERY_TIMEOUT_MS,
      )
    )[0];
    if (!v || v.length === 0) throw new EmbeddingsError("embeddings_bad_response");
    return v;
  } catch (erro) {
    log.warn("archive.search_embed_failed", { error_code: errorCode(erro) });
    return undefined;
  }
}

export async function searchArchive(
  db: Db,
  input: z.output<typeof searchArchiveInput>,
  deps: SearchDeps = {},
): Promise<SearchResult> {
  const termos = await semPalavrasVazias(db, termosDaPesquisa(input.query));
  if (termos.grupos.length === 0) {
    throw new DomainError(
      "VALIDATION",
      "Dados inválidos. query: precisa de pelo menos um termo a procurar (não só exclusões).",
    );
  }
  let match: "all" | "any" = "all";
  let linhas = await procurar(db, input, termos, "all");
  if (linhas.length === 0 && termos.grupos.length > 1) {
    match = "any";
    linhas = await procurar(db, input, termos, "any");
  }
  let retrieval: SearchResult["retrieval"] = "text";
  const vetor = await vetorDaPergunta(db, deps, input.query);
  if (vetor && deps.embedder) {
    try {
      linhas = await procurarHibrido(
        db,
        input,
        termos,
        match,
        deps.embedder,
        vetor,
        deps.maxDistance,
        deps.textCandidates,
      );
      retrieval = "hybrid";
      deps.debug?.hits.push(
        ...linhas.map((l) => ({ id: l.id, dist: l.dist ?? null, in_text: l.in_text === true })),
      );
    } catch (erro) {
      // Nunca falha a pesquisa: fica o resultado de texto.
      log.warn("archive.search_hybrid_failed", { error_code: errorCode(erro) });
    }
  }
  if (linhas.length === 0) {
    // Tabela de operação (QR): texto e filtros da pesquisa, nunca para logs. Nunca falha a pesquisa.
    try {
      const { query, ...filtros } = input;
      await db.query("insert into sistema.search_miss (query, filters) values ($1, $2::jsonb)", [
        query,
        JSON.stringify(filtros),
      ]);
    } catch {
      log.error("archive.search_miss_failed", { error_code: "search_miss_insert" });
    }
  }
  const results = linhas.map((r): SearchHit => {
    const e = excerto(r);
    return {
      id: r.id,
      kind: r.kind,
      title: r.title ?? r.filename ?? "Sem título",
      date: r.date,
      type: r.type,
      origin: originLabel(r),
      status: r.status,
      snippet: e.snippet,
      snippet_source: e.source,
      via: r.in_text === false ? "significado" : "texto",
    };
  });
  return { query: input.query, match, retrieval, count: results.length, results };
}

// ---------- lista ----------

export interface DocumentSummary {
  id: string;
  kind: "document" | "note";
  title: string;
  date: string;
  type: string | null;
  origin: string;
  status: string | null;
  page_count: number;
  /** Confirmados: de factos.lab_marker. Por confirmar: das flags da leitura (marker_count). */
  marker_count: number;
  out_of_range_count: number;
  markers_source: "confirmados" | "extraidos" | null;
}

export interface DocumentList {
  count: number;
  truncated: boolean;
  documents: DocumentSummary[];
}

export async function listDocuments(
  db: Queryable,
  input: z.output<typeof listDocumentsInput>,
): Promise<DocumentList> {
  const params: unknown[] = [];
  const filtros = where(input, params);
  const r = await db.query<{
    id: string;
    kind: "document" | "note";
    type: string | null;
    date: string;
    status: string | null;
    lab: string | null;
    doctor_name: string | null;
    specialty: string | null;
    filename: string | null;
    title: string | null;
    page_count: number;
    marker_count: number;
    out_of_range_count: number;
    has_flag_counts: boolean | null;
  }>(
    `with ${CATALOGO}
     select cat.id, cat.kind, cat.type, to_char(cat.day, 'YYYY-MM-DD') as date, cat.status,
            cat.lab, cat.doctor_name, cat.specialty, cat.filename, cat.page_count,
            (select t.title from arquivo.archive_text t
              where coalesce(t.document_id, t.note_id) = cat.id
              order by t.created_at desc, t.id desc limit 1) as title,
            case when cat.status = 'confirmed' then
              (select count(*)::int from factos.lab_marker m
                where m.document_id = cat.id and m.superseded_by is null)
            else coalesce((ds.flags ->> 'marker_count')::int, 0) end as marker_count,
            case when cat.status = 'confirmed' then
              (select count(*)::int from factos.lab_marker m
                where m.document_id = cat.id and m.superseded_by is null
                  and factos.ref_status(m.value, m.ref_low, m.ref_high, m.comparator, m.lab_flag)
                      in ('low', 'high'))
            else coalesce((ds.flags ->> 'out_of_range_count')::int, 0) end as out_of_range_count,
            (ds.flags ? 'marker_count') as has_flag_counts
       from cat
       left join factos.document_status ds on ds.document_id = cat.id and cat.kind = 'document'
      where true ${filtros}
      order by cat.day desc, cat.kind, title, cat.id`,
    params,
  );
  const todos = r.rows.map((x): DocumentSummary => ({
    id: x.id,
    kind: x.kind,
    title: x.title ?? x.filename ?? "Sem título",
    date: x.date,
    type: x.type,
    origin: originLabel(x),
    status: x.status,
    page_count: x.page_count,
    marker_count: x.marker_count,
    out_of_range_count: x.out_of_range_count,
    markers_source:
      x.status === "confirmed"
        ? x.marker_count > 0
          ? "confirmados"
          : null
        : x.has_flag_counts
          ? "extraidos"
          : null,
  }));
  // QR7: ficam os mais recentes que cabem na resposta.
  const { kept, cut } = fitToBudget(todos, (docs) => ({ count: todos.length, documents: docs }));
  return { count: todos.length, truncated: cut, documents: kept };
}

// ---------- documento ----------

export interface DocumentMarker {
  /** Posição na extração (accept_flagged de confirm_document usa-o). null nos já confirmados. */
  index: number | null;
  marker: string;
  /** Nome tal como vem impresso no documento. */
  printed_name: string | null;
  comparator: "<" | ">" | null;
  /** Avisos da verificação (unit_unknown, illegible...). Vazio se não há. */
  flags: string[];
  value: number | null;
  value_text: string | null;
  unit: string | null;
  ref_low: number | null;
  ref_high: number | null;
  ref_text: string | null;
  out_of_range: "low" | "high" | null;
  collected_on: string | null;
}

export interface DocumentDetail {
  id: string;
  kind: "document" | "note";
  title: string;
  type: string | null;
  date: string;
  origin: string;
  status: string | null;
  flags: Record<string, unknown>;
  filename: string | null;
  mime_type: string | null;
  page_count: number;
  language: string | null;
  summary_pt: string | null;
  tags: string[];
  markers_source: "confirmados" | "extraidos_por_confirmar" | "nenhum";
  /** Extração mostrada em `markers` quando por confirmar: confirm_document exige este id. */
  extraction_id: string | null;
  markers: DocumentMarker[];
  text: string;
  text_page: number;
  text_pages: number;
}

const extractedMarker = z.object({
  marker: z.string(),
  value: z.number().nullish(),
  value_text: z.string().nullish(),
  unit: z.string().nullish(),
  ref_low: z.number().nullish(),
  ref_high: z.number().nullish(),
  ref_text: z.string().nullish(),
  collected_on: z.string().nullish(),
  printed_name: z.string().nullish(),
  comparator: z.enum(["<", ">"]).nullish(),
  flags: z.array(z.string()).nullish(),
  // Calculado pela verificação (regra única) quando a leitura gravou a extração.
  out_of_range: z.enum(["low", "high"]).nullish(),
});

export async function getDocument(
  db: Queryable,
  input: z.output<typeof getDocumentInput>,
): Promise<DocumentDetail> {
  const params: unknown[] = [input.id];
  const c = await db.query<{
    id: string;
    kind: "document" | "note";
    type: string | null;
    date: string;
    status: string | null;
    lab: string | null;
    doctor_name: string | null;
    specialty: string | null;
    filename: string | null;
    page_count: number;
    mime_type: string | null;
    flags: Record<string, unknown> | null;
  }>(
    `with ${CATALOGO}
     select cat.id, cat.kind, cat.type, to_char(cat.day, 'YYYY-MM-DD') as date, cat.status,
            cat.lab, cat.doctor_name, cat.specialty, cat.filename, cat.page_count,
            (select mime_type from arquivo.document where id = cat.id) as mime_type,
            (select flags from factos.document_status where document_id = cat.id) as flags
       from cat where cat.id = $1`,
    params,
  );
  const d = c.rows[0];
  if (!d) throw new DomainError("NOT_FOUND", "Documento não encontrado.");

  const t = await db.query<{
    title: string | null;
    summary_pt: string | null;
    tags: string[];
    language: string;
    body: string;
  }>(
    `select title, summary_pt, tags, language, body from arquivo.archive_text
      where coalesce(document_id, note_id) = $1 order by created_at desc, id desc limit 1`,
    [input.id],
  );
  // Por pontos de código: um bloco nunca parte um par de substituição (emoji, etc.).
  const texto = Array.from(t.rows[0]?.body ?? "");
  const paginas = Math.max(1, Math.ceil(texto.length / TEXT_PAGE_CHARS));
  if (input.page > paginas) {
    throw new DomainError(
      "VALIDATION",
      `A página ${input.page} não existe: o texto tem ${paginas}.`,
    );
  }

  let markers: DocumentMarker[] = [];
  let fonte: DocumentDetail["markers_source"] = "nenhum";
  let extractionId: string | null = null;
  if (d.kind === "document") {
    const conf = await db.query<DocumentMarker>(
      `select null::int as index, marker, printed_name, comparator, flags,
              value::float8 as value, value_text, unit_original as unit,
              ref_low::float8 as ref_low, ref_high::float8 as ref_high, ref_text,
              case when factos.ref_status(value, ref_low, ref_high, comparator, lab_flag)
                        in ('low', 'high')
                   then factos.ref_status(value, ref_low, ref_high, comparator, lab_flag) end
                as out_of_range,
              to_char(collected_on, 'YYYY-MM-DD') as collected_on
         from factos.lab_marker where document_id = $1 and superseded_by is null
        order by collected_on, marker, id`,
      [input.id],
    );
    if (conf.rows.length > 0) {
      markers = conf.rows;
      fonte = "confirmados";
    } else if (d.status === "pending") {
      // Só um documento por confirmar mostra a extração. Confirmado sem marcadores aceites (todos
      // assinalados e sem accept_flagged) ou rejeitado: os valores lidos pela AI não são factos.
      const ex = await db.query<{ id: string; raw: { markers?: unknown } }>(
        `select id, raw from arquivo.document_extraction where document_id = $1
          order by created_at desc, id desc limit 1`,
        [input.id],
      );
      const lista = z.array(extractedMarker).safeParse(ex.rows[0]?.raw?.markers ?? []);
      if (lista.success && lista.data.length > 0) {
        markers = lista.data.map((m, index) => {
          return {
            index,
            marker: m.marker,
            printed_name: m.printed_name ?? null,
            comparator: m.comparator ?? null,
            flags: m.flags ?? [],
            value: m.value ?? null,
            value_text: m.value_text ?? null,
            unit: m.unit ?? null,
            ref_low: m.ref_low ?? null,
            ref_high: m.ref_high ?? null,
            ref_text: m.ref_text ?? null,
            collected_on: m.collected_on ?? null,
            // O que a verificação gravou: não se recalcula aqui.
            out_of_range: m.out_of_range ?? null,
          };
        });
        fonte = "extraidos_por_confirmar";
        extractionId = ex.rows[0]?.id ?? null;
      }
    }
  }

  const inicio = (input.page - 1) * TEXT_PAGE_CHARS;
  return {
    id: d.id,
    kind: d.kind,
    title: t.rows[0]?.title ?? d.filename ?? "Sem título",
    type: d.type,
    date: d.date,
    origin: originLabel(d),
    status: d.status,
    flags: d.flags ?? {},
    filename: d.filename,
    mime_type: d.mime_type,
    page_count: d.page_count,
    language: t.rows[0]?.language ?? null,
    summary_pt: t.rows[0]?.summary_pt ?? null,
    tags: t.rows[0]?.tags ?? [],
    markers_source: fonte,
    extraction_id: extractionId,
    markers,
    text: texto.slice(inicio, inicio + TEXT_PAGE_CHARS).join(""),
    text_page: input.page,
    text_pages: paginas,
  };
}

// ---------- ligação ao original ----------

export interface DocumentLink {
  document_id: string;
  available: boolean;
  url: string | null;
  expires_at: string | null;
  message_pt: string;
}

const SEM_FICHEIRO =
  "Este documento não tem ficheiro original guardado (é um documento de demonstração ou uma nota).";

/**
 * Ligação ao original. Sem ficheiro (seed, notas, armazenamento não configurado) devolve
 * `available: false` com uma mensagem em português: não é um erro do utilizador.
 */
export async function getDocumentLink(
  db: Queryable,
  store: OriginalStore | undefined,
  input: z.output<typeof getDocumentLinkInput>,
): Promise<DocumentLink> {
  const r = await db.query<{ storage_driver: string; storage_key: string | null }>(
    "select storage_driver, storage_key from arquivo.document where id = $1",
    [input.id],
  );
  const d = r.rows[0];
  if (!d) {
    const nota = await db.query("select 1 from arquivo.note where id = $1", [input.id]);
    if (!nota.rowCount) throw new DomainError("NOT_FOUND", "Documento não encontrado.");
    return nenhum(input.id, SEM_FICHEIRO);
  }
  if (d.storage_driver === "seed" || !d.storage_key) return nenhum(input.id, SEM_FICHEIRO);
  if (!store || store.driver !== d.storage_driver) {
    return nenhum(input.id, "O armazenamento dos originais não está disponível neste momento.");
  }
  try {
    const l = await store.link(d.storage_key);
    return {
      document_id: input.id,
      available: true,
      url: l.url,
      expires_at: l.expiresAt ? l.expiresAt.toISOString() : null,
      message_pt: "Ligação ao ficheiro original.",
    };
  } catch (e) {
    if (e instanceof StoreError) {
      throw new DomainError(
        "INVALID_STATE",
        "Não consegui obter a ligação agora. Tenta outra vez daqui a pouco.",
      );
    }
    throw e;
  }
}

function nenhum(id: string, message_pt: string): DocumentLink {
  return { document_id: id, available: false, url: null, expires_at: null, message_pt };
}
