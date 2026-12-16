// Indexação incremental do arquivo para o RAG (derivados.archive_chunk). Corre no job index_archive.
// Cada versão mais recente de archive_text sem pedaços para o modelo atual é partida, convertida
// em embeddings e gravada; os pedaços de versões antigas do mesmo documento ou nota são apagados.
// Idempotente. Nada do texto vai para logs: só contagens.
import { z } from "zod";
import type { Db } from "../../db/db.js";
import { EmbeddingsError, type Embedder } from "../../embeddings/embedder.js";
import { embedWithTimeout } from "../../embeddings/index.js";
import { errorCode } from "../../log.js";
import { runWrite } from "../audit.js";
import { CATALOGO } from "../archive.js";
import type { Ctx } from "../types.js";
import { chunkArchiveText, type ChunkSource } from "./chunk.js";

export const MAX_CHUNKS_PER_RUN = 200;
export const EMBED_BATCH = 32;
/** Tentativas por texto antes de deixar de o tentar (texto que falha sempre não bloqueia a fila). */
export const MAX_ATTEMPTS = 3;
/** As falhas por texto expiram: passado este prazo o texto volta a ser tentado. */
export const FAILURE_TTL_DAYS = 7;
/** Tempo máximo da sonda ao embedder (a primeira descarga do modelo local pode demorar). */
export const PROBE_TIMEOUT_MS = 120_000;
/** Chave do advisory lock que impede duas indexações em paralelo. */
export const INDEX_LOCK_KEY = 7_310_003;

export interface IndexDeps {
  db: Db;
  embedder: Embedder;
  ctx?: Ctx;
  maxChunks?: number;
  batchSize?: number;
  /** Consultado antes de cada lote de embeddings: true = parar (orçamento de tempo do job). */
  shouldStop?: () => boolean;
  /** Tempo máximo da sonda ao embedder (omissão: PROBE_TIMEOUT_MS). */
  probeTimeoutMs?: number;
}

export interface IndexResult {
  /**
   * 'locked': outra execução tem o lock, não se fez nada. 'unavailable': o embedder não funciona
   * (modelo que não descarrega, chave errada, rede); não se gravou nenhuma falha por texto.
   */
  status: "done" | "locked" | "unavailable";
  /** Só em 'unavailable': código estável do erro do embedder. */
  error_code?: string;
  /** Versões de texto indexadas nesta execução. */
  texts: number;
  /** Pedaços gravados. */
  chunks: number;
  /** Textos que falharam nesta execução (ficam registados; tentam-se até MAX_ATTEMPTS vezes). */
  failed: number;
  /** Ficam versões por indexar (limite de pedaços ou de tempo). */
  more: boolean;
}

interface PendingRow extends ChunkSource {
  archive_text_id: string;
  entity_id: string;
}

const gravarInput = z.strictObject({
  kind: z.enum(["document", "note"]),
  entity_id: z.uuid(),
  archive_text_id: z.uuid(),
  model: z.string().min(1),
  chunks: z
    .array(z.strictObject({ content: z.string().min(1), embedding: z.array(z.number()).min(1) }))
    .min(1),
});

/** Substitui os pedaços de um documento ou nota pelos da versão `archive_text_id`. */
async function gravarPedacos(db: Db, ctx: Ctx, input: z.input<typeof gravarInput>): Promise<void> {
  await runWrite(
    db,
    ctx,
    {
      action: "index_archive_text",
      entity: "archive_chunk",
      schema: gravarInput,
      entityIdOf: (i) => i.entity_id,
      async run(tx, i) {
        const coluna = i.kind === "document" ? "document_id" : "note_id";
        await tx.query(`delete from derivados.archive_chunk where ${coluna} = $1 and model = $2`, [
          i.entity_id,
          i.model,
        ]);
        await tx.query(
          `insert into derivados.archive_chunk
             (${coluna}, archive_text_id, ordinal, content, model, embedding)
           select $1, $2, t.ord - 1, t.content, $3, t.embedding::vector
             from unnest($4::text[], $5::text[]) with ordinality as t(content, embedding, ord)`,
          [
            i.entity_id,
            i.archive_text_id,
            i.model,
            i.chunks.map((c) => c.content),
            i.chunks.map((c) => `[${c.embedding.join(",")}]`),
          ],
        );
        return { result: undefined, entityId: i.entity_id, fields: ["content", "embedding"] };
      },
    },
    input,
  );
}

const falhaInput = z.strictObject({
  archive_text_id: z.uuid(),
  model: z.string().min(1),
  error_code: z.string().min(1).max(100),
  /** Texto sem nada para indexar: não vale a pena voltar a tentar. */
  final: z.boolean(),
});

/** Regista (ou incrementa) a falha de um texto. Só o código do erro, nunca texto. */
async function registarFalha(db: Db, ctx: Ctx, input: z.input<typeof falhaInput>): Promise<void> {
  await runWrite(
    db,
    ctx,
    {
      action: "record_index_failure",
      entity: "archive_chunk_failure",
      schema: falhaInput,
      entityIdOf: (i) => i.archive_text_id,
      async run(tx, i) {
        await tx.query(
          `insert into derivados.archive_chunk_failure (archive_text_id, model, error_code, attempts)
           values ($1, $2, $3, $4)
           on conflict (archive_text_id, model) do update
             set attempts = case
                   when derivados.archive_chunk_failure.last_at < now() - make_interval(days => $5)
                     then excluded.attempts
                   else derivados.archive_chunk_failure.attempts + 1 end,
                 error_code = excluded.error_code, last_at = now()`,
          [i.archive_text_id, i.model, i.error_code, i.final ? MAX_ATTEMPTS : 1, FAILURE_TTL_DAYS],
        );
        return { result: undefined, entityId: i.archive_text_id, fields: ["error_code"] };
      },
    },
    input,
  );
}

/** Versões mais recentes de texto ainda sem pedaços para o modelo, da mais antiga para a mais nova. */
async function pendentes(db: Db, model: string, limite: number): Promise<PendingRow[]> {
  const r = await db.query<PendingRow>(
    `with ${CATALOGO}
     select a.id as archive_text_id, cat.id as entity_id, cat.kind, cat.type,
            to_char(cat.day, 'YYYY-MM-DD') as date, cat.doctor_name, cat.specialty,
            a.title, a.summary_pt, a.body
       from arquivo.archive_text a
       join cat on cat.id = coalesce(a.document_id, a.note_id)
      where not exists (
              select 1 from arquivo.archive_text b
               where coalesce(b.document_id, b.note_id) = coalesce(a.document_id, a.note_id)
                 and (b.created_at, b.id) > (a.created_at, a.id))
        and not exists (
              select 1 from derivados.archive_chunk c
               where c.archive_text_id = a.id and c.model = $1)
        and not exists (
              select 1 from derivados.archive_chunk_failure f
               where f.archive_text_id = a.id and f.model = $1 and f.attempts >= $3
                  and f.last_at > now() - make_interval(days => $4))
      order by a.created_at, a.id
      limit $2`,
    [model, limite, MAX_ATTEMPTS, FAILURE_TTL_DAYS],
  );
  return r.rows;
}

type Escolhido = { row: PendingRow; pedacos: string[] };

export async function indexArchive(deps: IndexDeps): Promise<IndexResult> {
  const { db, embedder } = deps;
  const ctx = deps.ctx ?? { channel: "job" };
  const maxChunks = deps.maxChunks ?? MAX_CHUNKS_PER_RUN;
  const lote = deps.batchSize ?? EMBED_BATCH;
  // O lock vive numa transação que fica aberta (e parada) durante o trabalho, que corre noutras
  // ligações do pool: assim o lock não depende de uma ligação fixa e liberta-se sempre.
  return db.transaction(async (lockTx) => {
    const l = await lockTx.query<{ ok: boolean }>("select pg_try_advisory_xact_lock($1) as ok", [
      INDEX_LOCK_KEY,
    ]);
    if (!l.rows[0]?.ok) return { status: "locked", texts: 0, chunks: 0, failed: 0, more: false };

    const linhas = await pendentes(db, embedder.model, maxChunks + 1);
    let more = linhas.length > maxChunks;
    let texts = 0;
    let chunks = 0;
    let failed = 0;

    // Falhas de texto à espera de decisão: só contam (tentativas) se o embedder funciona.
    const emEspera: { row: PendingRow; erro: unknown }[] = [];
    const gravarFalha = async (row: PendingRow, erro: unknown, final: boolean): Promise<void> => {
      try {
        await registarFalha(db, ctx, {
          archive_text_id: row.archive_text_id,
          model: embedder.model,
          error_code: final ? "empty_text" : errorCode(erro),
          final,
        });
      } catch {
        // sem registo a falha repete-se na próxima execução; não pára os outros textos
      }
    };
    const falhar = async (row: PendingRow, erro: unknown, final = false): Promise<void> => {
      failed += 1;
      if (final) await gravarFalha(row, erro, true);
      else emEspera.push({ row, erro });
    };

    const escolhidos: Escolhido[] = [];
    let total = 0;
    for (const row of linhas.slice(0, maxChunks)) {
      // Pedaços vazios não valem nada; um texto sem nenhum fica registado e não bloqueia a fila.
      const pedacos = chunkArchiveText(row).filter((p) => p.trim() !== "");
      if (pedacos.length === 0) {
        await falhar(row, undefined, true);
        continue;
      }
      // Um texto grande não se parte entre execuções; só passa o limite se for o primeiro.
      if (total > 0 && total + pedacos.length > maxChunks) {
        more = true;
        break;
      }
      escolhidos.push({ row, pedacos });
      total += pedacos.length;
    }

    // Grava cada texto logo que os seus vetores estão prontos, num runWrite próprio.
    const gravar = async ({ row, pedacos }: Escolhido, vetores: number[][]): Promise<void> => {
      try {
        await gravarPedacos(db, ctx, {
          kind: row.kind,
          entity_id: row.entity_id,
          archive_text_id: row.archive_text_id,
          model: embedder.model,
          chunks: pedacos.map((content, k) => ({ content, embedding: vetores[k] as number[] })),
        });
        texts += 1;
        chunks += pedacos.length;
      } catch (erro) {
        await falhar(row, erro);
      }
    };
    const embeber = async (pedacos: string[]): Promise<number[][]> => {
      const saida: number[][] = [];
      for (let i = 0; i < pedacos.length; i += lote) {
        const parte = pedacos.slice(i, i + lote);
        const v = await embedder.embed(parte, "document");
        if (v.length !== parte.length) throw new EmbeddingsError("embeddings_bad_response");
        saida.push(...v);
      }
      return saida;
    };

    // Grupos de textos até ~um lote de pedaços (poucas chamadas); se o grupo falha, isola-se o texto
    // que falha tentando um a um.
    const grupos: Escolhido[][] = [];
    let grupo: Escolhido[] = [];
    let n = 0;
    for (const e of escolhidos) {
      grupo.push(e);
      n += e.pedacos.length;
      if (n >= lote) {
        grupos.push(grupo);
        grupo = [];
        n = 0;
      }
    }
    if (grupo.length > 0) grupos.push(grupo);

    // Sonda: se o embedder inteiro não funciona (modelo, chave, rede) não é culpa dos textos, por
    // isso termina-se sem gravar falhas por texto e a próxima execução volta a tentar.
    const sonda = async (): Promise<string | undefined> => {
      try {
        const v = await embedWithTimeout(
          embedder,
          ["ping"],
          "document",
          deps.probeTimeoutMs ?? PROBE_TIMEOUT_MS,
        );
        if (v.length !== 1) throw new EmbeddingsError("embeddings_bad_response");
        return undefined;
      } catch (erro) {
        return errorCode(erro);
      }
    };
    const indisponivel = (error_code: string): IndexResult => ({
      status: "unavailable",
      error_code,
      texts,
      chunks,
      failed,
      more: true,
    });
    if (grupos.length > 0) {
      const falha = await sonda();
      if (falha !== undefined) return indisponivel(falha);
    }

    let parado = false;
    for (const g of grupos) {
      if (deps.shouldStop?.()) {
        parado = true;
        break;
      }
      let vetores: number[][] | undefined;
      try {
        vetores = await embeber(g.flatMap((e) => e.pedacos));
      } catch (erro) {
        if (g.length === 1) {
          await falhar((g[0] as Escolhido).row, erro);
          continue;
        }
      }
      if (vetores) {
        let pos = 0;
        for (const e of g) {
          await gravar(e, vetores.slice(pos, pos + e.pedacos.length));
          pos += e.pedacos.length;
        }
        continue;
      }
      for (const e of g) {
        if (deps.shouldStop?.()) {
          parado = true;
          break;
        }
        try {
          await gravar(e, await embeber(e.pedacos));
        } catch (erro) {
          await falhar(e.row, erro);
        }
      }
      if (parado) break;
    }
    if (parado) more = true;
    // Uma falha é do texto quando outros textos desta execução passaram ou quando o embedder
    // continua a funcionar depois das falhas; se não, foi o embedder e não se grava nada.
    if (emEspera.length > 0) {
      const falha = texts > 0 ? undefined : await sonda();
      if (falha !== undefined) return indisponivel(falha);
      for (const { row, erro } of emEspera) await gravarFalha(row, erro, false);
    }
    return { status: "done", texts, chunks, failed, more };
  });
}
