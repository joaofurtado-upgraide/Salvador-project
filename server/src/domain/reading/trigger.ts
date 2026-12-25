// Gancho "documento guardado" (processo api): arranca a leitura em segundo plano. O job
// `read_documents` apanha o que este não chegar a ler (reinício, falha, lote ainda a chegar).
import { errorCode, log } from "../../log.js";
import type { OnDocumentStored } from "../originals.js";
import { BATCH_QUIET_MINUTES } from "./claim.js";
import { readPending, type ReaderDeps } from "./read-document.js";

export function createReadTrigger(deps: ReaderDeps | undefined): OnDocumentStored | undefined {
  if (!deps) return undefined;
  const correr = (documentId: string): void => {
    readPending(deps, { documentId }).catch((e: unknown) =>
      log.warn("document.read_trigger_failed", { error_code: errorCode(e) }),
    );
  };
  return async (documentId) => {
    const r = await deps.db.query<{ batch_id: string | null }>(
      "select batch_id from arquivo.document where id = $1",
      [documentId],
    );
    if (r.rows[0]?.batch_id) {
      // Lote: espera que a última página chegue. Se ainda não passou o tempo, o job apanha-o.
      setTimeout(() => correr(documentId), (BATCH_QUIET_MINUTES * 60 + 5) * 1000).unref();
      return;
    }
    correr(documentId);
  };
}
