import {
  buildAuthorizationUrl,
  requestTokens,
  type BrandOAuth,
  type BrandSettings,
} from "./provider.js";

export const OURA_AUTH_URL = "https://cloud.ouraring.com/oauth/authorize";
export const OURA_TOKEN_URL = "https://api.ouraring.com/oauth/token";
export const OURA_SCOPES = ["daily", "spo2", "heart_health", "workout", "personal"] as const;

/** Cliente OAuth da Oura (authorization code com PKCE; o refresh token é de uso único). */
export function ouraOAuth(settings: BrandSettings): BrandOAuth {
  return {
    brand: "oura",
    scopes: OURA_SCOPES,
    usesPkce: true,
    authorizationUrl: ({ state, codeChallenge }) =>
      buildAuthorizationUrl(settings, OURA_SCOPES, {
        state,
        ...(codeChallenge ? { code_challenge: codeChallenge, code_challenge_method: "S256" } : {}),
      }),
    exchangeCode: (code, codeVerifier) =>
      requestTokens(settings, {
        grant_type: "authorization_code",
        code,
        ...(settings.redirectUri ? { redirect_uri: settings.redirectUri } : {}),
        ...(codeVerifier ? { code_verifier: codeVerifier } : {}),
      }),
    refresh: (refreshToken) =>
      requestTokens(settings, { grant_type: "refresh_token", refresh_token: refreshToken }),
  };
}
