import {
  buildAuthorizationUrl,
  requestTokens,
  type BrandOAuth,
  type BrandSettings,
} from "./provider.js";

export const WHOOP_AUTH_URL = "https://api.prod.whoop.com/oauth/oauth2/auth";
export const WHOOP_TOKEN_URL = "https://api.prod.whoop.com/oauth/oauth2/token";
export const WHOOP_SCOPES = [
  "read:recovery",
  "read:cycles",
  "read:sleep",
  "read:workout",
  "read:body_measurement",
  "read:profile",
  "offline",
] as const;

/** Cliente OAuth da Whoop (authorization code; o `state` tem de ter pelo menos 8 caracteres). */
export function whoopOAuth(settings: BrandSettings): BrandOAuth {
  return {
    brand: "whoop",
    scopes: WHOOP_SCOPES,
    usesPkce: false,
    authorizationUrl: ({ state }) => buildAuthorizationUrl(settings, WHOOP_SCOPES, { state }),
    exchangeCode: (code) =>
      requestTokens(settings, {
        grant_type: "authorization_code",
        code,
        ...(settings.redirectUri ? { redirect_uri: settings.redirectUri } : {}),
      }),
    // Cada refresh devolve um refresh token novo e invalida o anterior.
    refresh: (refreshToken) =>
      requestTokens(settings, {
        grant_type: "refresh_token",
        refresh_token: refreshToken,
        scope: "offline",
      }),
  };
}
