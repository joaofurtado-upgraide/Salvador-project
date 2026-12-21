// Lê um documento com o LLM: prepara, chama (uma vez), verifica, procura duplicados e grava.
// Nada de conteúdo de documentos em logs: só ids, contagens e códigos estáveis.
import type { Db } from "../../db/db.js";
import { LlmError, type LlmClient } from "../../llm/client.js";
import { errorCode, log } from "../../log.js";
import { StoreError, type OriginalStore } from "../../store/original-store.js";
import { recordReadError, recordReading } from "../documents.js";
import { lisbonDay } from "../time.js";
import { normalizeLabFlag } from "../markers/ref-status.js";
import { claimReads, type ReadClaim } from "./claim.js";
import { findProbableDuplicate } from "./duplicates.js";
import { llmExtractionSchema } from "./extract-schema.js";
import { prepareParts, PrepareError, type HeicConverter } from "./prepare.js";
import { buildSystemPrompt, INSTRUCTION, PROMPT_VERSION } from "./prompt.js";
import { verifyExtraction } from "./verify.js";

/** Transcrição de documentos longos pode ser grande. */
export const READ_MAX_TOKENS = 64000;

export interface ReaderDeps {
  db: Db;
  store: OriginalStore;
  llm: LlmClient;
  model: string;
  now?: () => Date;
  convertHeic?: HeicConverter;
}

const TIPOS_TITULO: Record<string, string> = {
  analises: "Análises",
  relatorio_medico: "Relatório médico",
  receita: "Receita",
  exame_imagem: "Exame de imagem",
  outro: "Documento",
};

function dataPt(iso: string): string {
  const [a, m, d] = iso.split("-");
  return `${d}/${m}/${a}`;
}

function codigoDoErro(e: unknown): string {
  if (e instanceof LlmError || e instanceof PrepareError || e instanceof StoreError) return e.code;
  return "read_failed";
}

/** Lê um documento já reclamado. Nunca lança: o resultado fica na base de dados. */
export async function readDocument(
  deps: ReaderDeps,
  claim: ReadClaim,
): Promise<"pending" | "read_error" | "discarded"> {
  const documentId = claim.document_id;
  const now = deps.now ?? (() => new Date());
  try {
    const p = await deps.db.query<{
      storage_driver: string;
      storage_key: string | null;
      mime_type: string | null;
      received_at: Date;
    }>(
      `select storage_driver, storage_key, mime_type, received_at
         from arquivo.document
        where id = $1 or batch_primary_id = $1
        order by received_at, created_at, id`,
      [documentId],
    );
    if (p.rows.length === 0) throw new PrepareError("unsupported_media");
    const paginas = [];
    for (const r of p.rows) {
      if (!r.storage_key || r.storage_driver !== deps.store.driver) {
        throw new StoreError("store_not_found", "Original indisponível.");
      }
      paginas.push({ bytes: await deps.store.get(r.storage_key), mime: r.mime_type ?? "" });
    }
    const parts = await prepareParts(
      paginas,
      deps.convertHeic ? { convertHeic: deps.convertHeic } : {},
    );
    const res = await deps.llm.extract({
      model: deps.model,
      system: buildSystemPrompt(),
      parts,
      instruction: INSTRUCTION,
      schema: llmExtractionSchema,
      maxTokens: READ_MAX_TOKENS,
    });
    const ext = res.output;
    const recebido = lisbonDay(new Date(p.rows[0]?.received_at ?? now()));
    const v = verifyExtraction(ext, { today: lisbonDay(now()), fallbackDate: recebido });
    const duplicado = await findProbableDuplicate(deps.db, documentId, ext.lab, v.markers);
    const titulo = `${TIPOS_TITULO[ext.doc_type] ?? "Documento"} de ${dataPt(v.doc_date)}${
      ext.lab ? `, ${ext.lab}` : ""
    }`;
    const gravado = await recordReading(
      deps.db,
      { channel: "job", now: now() },
      {
        document_id: documentId,
        lease_token: claim.lease_token,
        model: res.model,
        prompt_version: PROMPT_VERSION,
        usage: res.usage,
        llm_output: ext,
        verified: {
          doc_type: ext.doc_type,
          doc_date: v.doc_date,
          lab: ext.lab,
          language: ext.language,
          doctor: ext.doctor,
          specialty: ext.specialty,
          summary_pt: ext.summary_pt,
          tags: ext.tags,
          transcription: ext.transcription,
          markers: v.markers.map((m) => ({
            marker: m.marker,
            value: m.value,
            value_text: m.value_text,
            unit: m.unit,
            value_converted: m.value_converted,
            unit_converted: m.unit_converted,
            ref_low: m.ref_low,
            ref_high: m.ref_high,
            ref_text: m.ref_text,
            collected_on: m.collected_on,
            comparator: m.comparator,
            flags: m.flags,
            printed_name: m.printed_name,
            ref_low_converted: m.ref_low_converted,
            ref_high_converted: m.ref_high_converted,
            out_of_range: m.out_of_range,
            lab_flag: normalizeLabFlag(m.lab_flag),
          })),
        },
        title: titulo,
        specialty: ext.specialty,
        page_count: paginas.length,
        doc_date_missing: v.doc_date_missing,
        probable_duplicate_of: duplicado,
      },
    );
    if (gravado.discarded) {
      // Perdeu o lease (tentativa lenta), o documento já foi tratado ou chegou uma página do lote
      // durante a leitura: o resultado é deitado fora.
      log.warn("document.read_discarded", { result: "discarded" });
      return "discarded";
    }
    log.info("document.read", { result: "pending", count: v.marker_count });
    return "pending";
  } catch (e) {
    const code = codigoDoErro(e);
    log.warn("document.read_failed", { error_code: code === "read_failed" ? errorCode(e) : code });
    await recordReadError(
      deps.db,
      { channel: "job", now: now() },
      { document_id: documentId, lease_token: claim.lease_token, code },
    );
    return "read_error";
  }
}

/**
 * Reclama o que está por ler (ou um documento em particular) e lê, com no máximo 4 em paralelo.
 * Devolve quantos passaram a 'pending' e quantos falharam.
 */
export async function readPending(
  deps: ReaderDeps,
  opts: { documentId?: string } = {},
): Promise<{ claimed: number; pending: number; failed: number; discarded: number }> {
  const now = deps.now ?? (() => new Date());
  const ids = await claimReads(
    deps.db,
    { channel: "job", now: now() },
    opts.documentId ? { document_id: opts.documentId } : {},
  );
  const resultados = await Promise.all(ids.map((c) => readDocument(deps, c)));
  const pending = resultados.filter((r) => r === "pending").length;
  const discarded = resultados.filter((r) => r === "discarded").length;
  return {
    claimed: ids.length,
    pending,
    failed: resultados.length - pending - discarded,
    discarded,
  };
}
