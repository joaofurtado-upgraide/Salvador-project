// getAccessToken: o que a sincronização (D1) usa para falar com as APIs das marcas.
import type { Config } from "../config.js";
import type { Db } from "../db/db.js";
import { getFreshAccessToken, precisaDeReligar } from "../domain/connections.js";
import { DomainError } from "../domain/errors.js";
import { getBrandOAuth } from "./brands.js";
import { parseEncryptionKey } from "./crypto.js";
import type { Brand } from "./provider.js";

export interface AccessTokenDeps {
  db: Db;
  config: Config;
  /** Relógio injetável (testes). */
  now?: () => Date;
}

/**
 * Access token válido da marca. Renova se faltarem menos de 5 minutos para expirar (com lock por
 * marca).
 *
 * Erros:
 * - `DomainError` INVALID_STATE: Oura desligada (`OURA_ENABLED=false`), ou a ligação não existe, está
 *   desligada ou precisa de novo login (`oauth:connect`). Nestes casos não se escreve nada.
 * - `OperatorError`: a marca não tem credenciais configuradas (ou falta a `TOKEN_ENCRYPTION_KEY`).
 *   Quem chama de forma recorrente (jobs) verifica `brandConfigured` antes: marca sem credenciais
 *   não é um erro.
 * - `OAuthError` (`unavailable`, `rejected`): falha transitória ou recusa da marca no refresh.
 */
export async function getAccessToken(brand: Brand, deps: AccessTokenDeps): Promise<string> {
  if (brand === "oura" && !deps.config.OURA_ENABLED) {
    throw new DomainError("INVALID_STATE", "A Oura está desligada.");
  }
  const key = parseEncryptionKey(deps.config.TOKEN_ENCRYPTION_KEY);
  const oauth = getBrandOAuth(deps.config, brand, deps.now);
  const outcome = await getFreshAccessToken(
    deps.db,
    { channel: "job", ...(deps.now ? { now: deps.now() } : {}) },
    key,
    brand,
    (refreshToken) => oauth.refresh(refreshToken),
  );
  if (outcome.kind === "needs_relogin") throw precisaDeReligar(brand);
  return outcome.accessToken;
}
