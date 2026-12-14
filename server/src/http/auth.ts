// Autenticação do conector por chave fixa (QR1). Só se guardam hashes SHA-256 da chave.
import { createHash, timingSafeEqual } from "node:crypto";

export interface AuthConfig {
  MCP_API_KEY_SHA256?: string | undefined;
}

const HEX_SHA256 = /^[0-9a-f]{64}$/;

function entradas(valor: string | undefined): string[] {
  return (valor ?? "")
    .split(",")
    .map((h) => h.trim().toLowerCase())
    .filter((h) => h.length > 0);
}

/** Lê a lista de hashes (um ou dois, separados por vírgula). Ignora entradas que não sejam SHA-256 hex. */
export function parseKeyHashes(valor: string | undefined): Buffer[] {
  return entradas(valor)
    .filter((h) => HEX_SHA256.test(h))
    .map((h) => Buffer.from(h, "hex"));
}

/** Verdadeiro se alguma entrada configurada não for um SHA-256 em hex (por exemplo, uma gralha na rotação). */
export function hasMalformedKeyHash(valor: string | undefined): boolean {
  return entradas(valor).some((h) => !HEX_SHA256.test(h));
}

/**
 * Verifica o cabeçalho `Authorization: Bearer <chave>`. Compara o hash do valor recebido com
 * cada hash configurado, em tempo constante. A chave nunca é registada.
 */
export function verifyMcpCredential(
  header: string | null | undefined,
  config: AuthConfig,
): boolean {
  const hashes = parseKeyHashes(config.MCP_API_KEY_SHA256);
  const m = /^Bearer (\S+)$/.exec(header ?? "");
  const recebida = m?.[1];
  if (!recebida || hashes.length === 0) return false;
  const hash = createHash("sha256").update(recebida).digest();
  let ok = false;
  for (const esperado of hashes) {
    if (timingSafeEqual(hash, esperado)) ok = true;
  }
  return ok;
}

export interface FailureLimiter {
  /** Regista uma falha de autenticação deste cliente. */
  recordFailure(client: string): void;
  /** Verdadeiro se o cliente passou o limite de falhas na janela. */
  isBlocked(client: string): boolean;
}

export interface FailureLimiterOptions {
  /** Falhas permitidas por janela; bloqueia ao passar deste valor. */
  max?: number;
  windowMs?: number;
  now?: () => number;
}

const LIMITE_CLIENTES = 10_000;

/** Limite simples em memória: mais de `max` falhas numa janela deslizante bloqueia o cliente. */
export function createFailureLimiter(options: FailureLimiterOptions = {}): FailureLimiter {
  const max = options.max ?? 20;
  const windowMs = options.windowMs ?? 60_000;
  const now = options.now ?? Date.now;
  const falhas = new Map<string, number[]>();

  function recentes(client: string): number[] {
    const limite = now() - windowMs;
    const lista = (falhas.get(client) ?? []).filter((t) => t > limite);
    if (lista.length === 0) falhas.delete(client);
    else falhas.set(client, lista);
    return lista;
  }

  return {
    recordFailure(client) {
      const lista = recentes(client);
      lista.push(now());
      falhas.set(client, lista);
      if (falhas.size > LIMITE_CLIENTES) {
        for (const k of [...falhas.keys()]) recentes(k);
        // Se continuar cheio (ataque distribuído), descarta os mais antigos.
        for (const k of falhas.keys()) {
          if (falhas.size <= LIMITE_CLIENTES) break;
          falhas.delete(k);
        }
      }
    },
    isBlocked: (client) => recentes(client).length > max,
  };
}
