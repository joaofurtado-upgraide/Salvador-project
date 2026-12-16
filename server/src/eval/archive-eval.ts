// Avaliação do arquivo (RAG-2): carrega um corpus fictício, corre as perguntas por um modo de
// pesquisa e calcula as métricas. O modo "texto" chama searchArchive (a mesma função que a
// ferramenta search_archive usa); outros modos entram como `SearchFn`.

import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import type { Db } from "../db/db.js";
import { searchArchive, searchArchiveInput, type SearchDeps } from "../domain/archive.js";
import { indexArchive } from "../domain/rag/index-archive.js";
import type { Embedder } from "../embeddings/embedder.js";
import { confirmDocument, registerExtraction } from "../domain/documents.js";
import { ingestDocument, ingestDoctors, linkDocumentContext } from "../domain/ingest-brain.js";
import { saveNote } from "../domain/notes.js";
import type { Ctx } from "../domain/types.js";
import { summarizeRankings, type Metrics } from "./archive-metrics.js";

const AQUI = dirname(fileURLToPath(import.meta.url));
export const EVAL_DIR = resolve(AQUI, "../../eval/archive");
export const CORPUS_PATH = resolve(EVAL_DIR, "corpus.json");
export const QUESTIONS_PATH = resolve(EVAL_DIR, "questions.json");
/** `text` grava results/text.json; `hybrid` grava results/hybrid-<driver>.json. */
export const resultsPath = (mode: string, driver?: string): string =>
  resolve(
    EVAL_DIR,
    "results",
    mode === "hybrid" && driver ? `hybrid-${driver}.json` : `${mode}.json`,
  );

export const EVAL_MODES = ["text", "hybrid"] as const;
export type EvalMode = (typeof EVAL_MODES)[number];

const documentSchema = z.strictObject({
  id: z.string().min(1),
  kind: z.enum(["consulta", "carta", "alta", "analises", "imagem", "nota"]),
  language: z.enum(["pt", "en"]),
  date: z.iso.date(),
  doctor: z.string().nullable(),
  specialty: z.string().nullable(),
  title: z.string().min(1),
  summary_pt: z.string().nullable(),
  tags: z.array(z.string()),
  body: z.string().min(1),
});
export type CorpusDocument = z.infer<typeof documentSchema>;

const questionSchema = z.strictObject({
  id: z.string().min(1),
  category: z.string().min(1),
  query: z.string().min(1),
  filters: z
    .strictObject({
      type: z.string().optional(),
      from: z.string().optional(),
      to: z.string().optional(),
      doctor: z.string().optional(),
      specialty: z.string().optional(),
    })
    .optional(),
  expected: z.array(z.string()),
});
export type EvalQuestion = z.infer<typeof questionSchema>;

export async function readCorpus(path = CORPUS_PATH): Promise<CorpusDocument[]> {
  const raw: unknown = JSON.parse(await readFile(path, "utf8"));
  return z.strictObject({ documents: z.array(documentSchema) }).parse(raw).documents;
}

export async function readQuestions(path = QUESTIONS_PATH): Promise<EvalQuestion[]> {
  const raw: unknown = JSON.parse(await readFile(path, "utf8"));
  return z.strictObject({ questions: z.array(questionSchema) }).parse(raw).questions;
}

/** Tipo do documento na base (factos.document_status.doc_type) para cada tipo do corpus. */
const DOC_TYPE: Record<Exclude<CorpusDocument["kind"], "nota">, string> = {
  consulta: "relatorio_medico",
  alta: "relatorio_medico",
  carta: "outro",
  analises: "analises",
  imagem: "exame_imagem",
};

const LAB = "Laboratório Exemplo";
const sha = (id: string) => createHash("sha256").update(`eval-archive:${id}`).digest("hex");
const meioDia = (date: string) => new Date(`${date}T12:00:00.000Z`);

/**
 * A avaliação só corre numa base vazia: o corpus fictício nunca se mistura com dados existentes
 * (o arquivo só acrescenta, não se desfaz).
 */
export async function assertEmptyArchive(db: Db): Promise<void> {
  const r = await db.query<{ n: string }>(
    `select ((select count(*) from arquivo.document) + (select count(*) from arquivo.note))::text as n`,
  );
  if (Number(r.rows[0]?.n ?? 0) > 0) {
    throw new Error(
      "A base de dados já tem documentos ou notas: a avaliação só corre numa base vazia.",
    );
  }
}

/**
 * Carrega o corpus pelos casos de uso do arquivo: médicos (ingestDoctors), documentos
 * (ingestDocument + registerExtraction + confirmDocument + linkDocumentContext) e notas (saveNote).
 * O `ctx.now` é fixo por documento (meio-dia UTC da data do documento).
 * Não há inserções diretas. Devolve o mapa id da base -> id do corpus.
 */
export async function loadCorpus(db: Db, docs: CorpusDocument[]): Promise<Map<string, string>> {
  const idMap = new Map<string, string>();
  const medicos = [
    ...new Map(docs.filter((d) => d.doctor).map((d) => [d.doctor as string, d.specialty ?? null])),
  ];
  const baseCtx: Ctx = { channel: "seed", now: meioDia("2026-01-01") };
  const ids = await ingestDoctors(
    db,
    baseCtx,
    medicos.map(([name, specialty]) => ({ name, specialty, language: null })),
  );
  const doctorId = new Map(medicos.map(([name], i) => [name, ids[i] as string]));

  for (const d of [...docs].sort(
    (a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id),
  )) {
    const ctx: Ctx = { channel: "seed", now: meioDia(d.date) };
    const medico = d.doctor ? (doctorId.get(d.doctor) ?? null) : null;
    if (d.kind === "nota") {
      const nota = await saveNote(db, ctx, {
        text: d.body,
        topic: d.title,
        ...(medico ? { doctor_id: medico } : {}),
      });
      idMap.set(nota.id, d.id);
      continue;
    }
    const id = await ingestDocument(db, ctx, {
      sha256: sha(d.id),
      storage_driver: "seed",
      filename: `${d.id}.pdf`,
      mime_type: "application/pdf",
      size_bytes: d.body.length,
      origin: "seed",
      received_at: meioDia(d.date).toISOString(),
      archive_text: {
        language: d.language,
        title: d.title,
        summary_pt: d.summary_pt,
        tags: d.tags,
        body: d.body,
      },
    });
    await registerExtraction(db, ctx, {
      document_id: id,
      model: "seed",
      prompt_version: "eval-1",
      raw: {
        doc_date: d.date,
        lab: d.kind === "analises" ? LAB : null,
        doc_type: DOC_TYPE[d.kind],
        markers: [],
      },
    });
    await confirmDocument(db, ctx, id);
    if (medico || d.specialty) {
      await linkDocumentContext(db, ctx, {
        document_id: id,
        doctor_id: medico,
        specialty: d.specialty,
      });
    }
    idMap.set(id, d.id);
  }
  return idMap;
}

/** Função de pesquisa de um modo: devolve os ids do corpus, do mais para o menos relevante. */
export type SearchFn = (question: EvalQuestion) => Promise<string[]>;

/** Modo "texto": searchArchive tal como está (a função de domínio da ferramenta search_archive). */
export function textSearch(db: Db, idMap: ReadonlyMap<string, string>): SearchFn {
  return async (q) => {
    const input = searchArchiveInput.parse({ query: q.query, ...q.filters });
    const r = await searchArchive(db, input);
    return r.results.map((h) => idMap.get(h.id) ?? `desconhecido:${h.id}`);
  };
}

/**
 * Indexa o corpus carregado (pedaços e embeddings) com o embedder dado, até não faltar nada.
 * Devolve o número de pedaços gravados.
 */
export async function indexCorpus(db: Db, embedder: Embedder): Promise<number> {
  let chunks = 0;
  for (;;) {
    const r = await indexArchive({ db, embedder });
    if (r.status === "locked") throw new Error("index_locked");
    if (r.failed > 0) throw new Error("index_failed");
    chunks += r.chunks;
    if (!r.more) return chunks;
  }
}

/** Modo "hybrid": searchArchive com o embedder (RRF entre texto e pedaços). O corpus já está indexado. */
export function hybridSearch(
  db: Db,
  idMap: ReadonlyMap<string, string>,
  rag: SearchDeps,
  /** Calibração: por pergunta, "id distância t|v" (t: veio do texto; v: só do ramo vetorial). */
  debug?: Record<string, string[]>,
): SearchFn {
  return async (q) => {
    const input = searchArchiveInput.parse({ query: q.query, ...q.filters });
    const coletor = { hits: [] as { id: string; dist: number | null; in_text: boolean }[] };
    const r = await searchArchive(db, input, { ...rag, debug: coletor });
    if (r.retrieval !== "hybrid") throw new Error("hybrid_not_used");
    if (debug) {
      debug[q.id] = coletor.hits.map(
        (h) =>
          `${idMap.get(h.id) ?? h.id} ${h.dist === null ? "-" : h.dist.toFixed(4)} ${h.in_text ? "t" : "v"}`,
      );
    }
    return r.results.map((h) => idMap.get(h.id) ?? `desconhecido:${h.id}`);
  };
}

export interface FailedQuestion {
  id: string;
  query: string;
  expected: string[];
  /** missed: algum esperado não ficou nos 5 primeiros; false_positive: devolveu algo sem haver resposta. */
  reason: "missed" | "false_positive";
  /** Posição (a partir de 1) do primeiro relevante; null se nenhum foi devolvido. */
  first_relevant_rank: number | null;
  /** Os 5 primeiros ids devolvidos. */
  returned: string[];
}

export interface EvalResult {
  mode: string;
  questions: number;
  answerable: number;
  unanswerable: number;
  metrics: Metrics;
  failed: FailedQuestion[];
  /** Só nos modos com embeddings: modelo, revisão, dtype e versão da biblioteca. */
  embedder?: Record<string, string>;
  /** Só calibração, nunca na resposta da ferramenta: distâncias do melhor pedaço por documento devolvido. */
  debug?: { distances: Record<string, string[]> };
}

export async function runArchiveEval(opts: {
  mode: string;
  questions: EvalQuestion[];
  search: SearchFn;
  embedder?: Record<string, string> | undefined;
  distances?: Record<string, string[]> | undefined;
}): Promise<EvalResult> {
  const rankings: { expected: string[]; ranked: string[] }[] = [];
  const failed: FailedQuestion[] = [];
  for (const q of opts.questions) {
    const ranked = await opts.search(q);
    rankings.push({ expected: q.expected, ranked });
    const alvo = new Set(q.expected);
    const primeiro = ranked.findIndex((id) => alvo.has(id));
    const top5 = new Set(ranked.slice(0, 5));
    const falhou: FailedQuestion["reason"] | null =
      q.expected.length === 0
        ? ranked.length > 0
          ? "false_positive"
          : null
        : q.expected.every((id) => top5.has(id))
          ? null
          : "missed";
    if (falhou) {
      failed.push({
        id: q.id,
        query: q.query,
        expected: q.expected,
        reason: falhou,
        first_relevant_rank: primeiro < 0 ? null : primeiro + 1,
        returned: ranked.slice(0, 5),
      });
    }
  }
  const answerable = opts.questions.filter((q) => q.expected.length > 0).length;
  return {
    mode: opts.mode,
    questions: opts.questions.length,
    answerable,
    unanswerable: opts.questions.length - answerable,
    metrics: summarizeRankings(rankings),
    failed,
    ...(opts.embedder ? { embedder: opts.embedder } : {}),
    ...(opts.distances ? { debug: { distances: opts.distances } } : {}),
  };
}

/** JSON estável: as chaves seguem a ordem em que `runArchiveEval` as constrói. */
export const serializeResult = (r: EvalResult): string => `${JSON.stringify(r, null, 2)}\n`;
