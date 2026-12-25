// Dead man's switch do backup: depois de um backup bem-sucedido faz um GET ao URL externo
// (BACKUP_HEARTBEAT_URL). O URL é um segredo: nunca vai para o log, nem no erro.
import { log } from "../log.js";

export const PING_TIMEOUT_MS = 10_000;

/** true se o serviço externo respondeu 2xx. Nunca lança: uma falha do ping não invalida o backup. */
export async function pingBackupHeartbeat(
  url: string,
  fetchImpl: typeof fetch = fetch,
): Promise<boolean> {
  try {
    const r = await fetchImpl(url, {
      method: "GET",
      signal: AbortSignal.timeout(PING_TIMEOUT_MS),
    });
    await r.body?.cancel().catch(() => undefined);
    if (!r.ok) {
      log.warn("backup.heartbeat_failed", { error_code: "heartbeat_http_error", status: r.status });
      return false;
    }
    return true;
  } catch (erro) {
    const timeout =
      erro instanceof Error && (erro.name === "TimeoutError" || erro.name === "AbortError");
    log.warn("backup.heartbeat_failed", {
      error_code: timeout ? "heartbeat_timeout" : "heartbeat_unreachable",
    });
    return false;
  }
}
