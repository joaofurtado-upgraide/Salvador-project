// Autenticação do conector por chave fixa (QR1). Só se guardam hashes SHA-256 da chave.
import { createHash, timingSafeEqual } from "node:crypto";

export interface AuthConfig {
  MCP_API_KEY_SHA256?: string | undefined;
  SHORTCUTS_TOKEN_SHA256?: string | undefined;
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
 * Verifica o cabeçalho `Authorization: Bearer <valor>` contra uma lista de hashes (função única
 * para a chave do MCP e para o token dos Atalhos). Compara o hash do valor recebido com cada hash
 * configurado, em tempo constante. O valor nunca é registado.
 */
export function verifyBearerToken(header: string | null | undefined, hashes: Buffer[]): boolean {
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

/** Chave do conector (`/mcp`). */
export function verifyMcpCredential(
  header: string | null | undefined,
  config: AuthConfig,
): boolean {
  return verifyBearerToken(header, parseKeyHashes(config.MCP_API_KEY_SHA256));
}

/** Token dos Atalhos (`/v1`). Uma chave do MCP nunca passa aqui, nem o contrário. */
export function verifyShortcutsToken(
  header: string | null | undefined,
  config: AuthConfig,
): boolean {
  return verifyBearerToken(header, parseKeyHashes(config.SHORTCUTS_TOKEN_SHA256));
}

/** Identificador estável (hash) do token apresentado, para o limite por token. Null sem Bearer. */
export function tokenFingerprint(header: string | null | undefined): string | null {
  const m = /^Bearer (\S+)$/.exec(header ?? "");
  return m?.[1] ? createHash("sha256").update(m[1]).digest("hex") : null;
}

export interface TokenRateLimiter {
  /** Conta um pedido deste token; `allowed` é falso se já passou o limite da janela. */
  consume(token: string): { allowed: boolean; retryAfterSec: number };
}

export interface TokenRateLimiterOptions {
  /** Pedidos por janela (omissão: 120). */
  max?: number;
  /** Janela deslizante em ms (omissão: 1 hora). */
  windowMs?: number;
  now?: () => number;
}

/**
 * Limite por token (QR1: 120 pedidos por hora), em memória, com janela deslizante. Independente do
 * limitador de falhas de autenticação do MCP. Pedidos recusados não contam nem prolongam o bloqueio.
 */
export function createTokenRateLimiter(options: TokenRateLimiterOptions = {}): TokenRateLimiter {
  const max = options.max ?? 120;
  const windowMs = options.windowMs ?? 3_600_000;
  const now = options.now ?? Date.now;
  const pedidos = new Map<string, number[]>();
  return {
    consume(token) {
      const agora = now();
      const lista = (pedidos.get(token) ?? []).filter((t) => t > agora - windowMs);
      if (lista.length >= max) {
        pedidos.set(token, lista);
        const maisAntigo = lista[0] ?? agora;
        return {
          allowed: false,
          retryAfterSec: Math.max(1, Math.ceil((maisAntigo + windowMs - agora) / 1000)),
        };
      }
      lista.push(agora);
      pedidos.set(token, lista);
      return { allowed: true, retryAfterSec: 0 };
    },
  };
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
