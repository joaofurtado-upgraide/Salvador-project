// Das variáveis de ambiente ao cliente OAuth de cada marca.
import type { Config } from "../config.js";
import { OperatorError } from "../domain/errors.js";
import { OURA_AUTH_URL, OURA_TOKEN_URL, ouraOAuth } from "./oura-oauth.js";
import type { Brand, BrandOAuth, BrandSettings } from "./provider.js";
import { WHOOP_AUTH_URL, WHOOP_TOKEN_URL, whoopOAuth } from "./whoop-oauth.js";

export const BRAND_NAMES: Record<Brand, string> = { whoop: "Whoop", oura: "Oura" };

export function isBrand(valor: string | undefined): valor is Brand {
  return valor === "whoop" || valor === "oura";
}

/** A marca está ligada à configuração (credenciais definidas e, na Oura, não desligada). */
export function brandConfigured(config: Config, brand: Brand): boolean {
  if (brand === "whoop") return config.WHOOP_CLIENT_ID !== undefined;
  return config.OURA_ENABLED && config.OURA_CLIENT_ID !== undefined;
}

/** Lança OperatorError se a marca não estiver configurada (mensagem só com nomes de variáveis). */
export function getBrandOAuth(config: Config, brand: Brand, now?: () => Date): BrandOAuth {
  if (brand === "oura" && !config.OURA_ENABLED) {
    throw new OperatorError("A Oura está desligada (OURA_ENABLED=false).");
  }
  const prefixo = brand === "whoop" ? "WHOOP" : "OURA";
  const id = brand === "whoop" ? config.WHOOP_CLIENT_ID : config.OURA_CLIENT_ID;
  const segredo = brand === "whoop" ? config.WHOOP_CLIENT_SECRET : config.OURA_CLIENT_SECRET;
  if (id === undefined || segredo === undefined) {
    throw new OperatorError(
      `Faltam as variáveis ${prefixo}_CLIENT_ID e ${prefixo}_CLIENT_SECRET (credenciais da app da ${BRAND_NAMES[brand]}).`,
    );
  }
  const settings: BrandSettings =
    brand === "whoop"
      ? {
          clientId: id,
          clientSecret: segredo,
          redirectUri: config.WHOOP_REDIRECT_URI,
          authUrl: config.WHOOP_AUTH_URL ?? WHOOP_AUTH_URL,
          tokenUrl: config.WHOOP_TOKEN_URL ?? WHOOP_TOKEN_URL,
          ...(now ? { now } : {}),
        }
      : {
          clientId: id,
          clientSecret: segredo,
          redirectUri: config.OURA_REDIRECT_URI,
          authUrl: config.OURA_AUTH_URL ?? OURA_AUTH_URL,
          tokenUrl: config.OURA_TOKEN_URL ?? OURA_TOKEN_URL,
          ...(now ? { now } : {}),
        };
  return brand === "whoop" ? whoopOAuth(settings) : ouraOAuth(settings);
}
