// Parte comum dos clientes OAuth das marcas: pedido ao endpoint de tokens e interpretação da resposta.
// Nunca se regista nem se propaga o corpo das respostas (podem conter tokens).
export type Brand = "whoop" | "oura";
export const BRANDS: readonly Brand[] = ["whoop", "oura"];

export interface TokenSet {
  accessToken: string;
  /** Pode faltar num refresh (a marca não rodou o token): mantém-se o anterior. */
  refreshToken: string | null;
  expiresAt: Date;
  scopes: string[] | null;
}

export type OAuthErrorCode = "invalid_grant" | "rejected" | "unavailable";

/** Falha no endpoint de tokens. A mensagem é fixa: nunca leva o corpo da resposta. */
export class OAuthError extends Error {
  readonly code: OAuthErrorCode;
  constructor(code: OAuthErrorCode) {
    super(`oauth: ${code}`);
    this.name = "OAuthError";
    this.code = code;
  }
}

export interface BrandOAuth {
  brand: Brand;
  scopes: readonly string[];
  usesPkce: boolean;
  authorizationUrl(p: { state: string; codeChallenge?: string }): string;
  exchangeCode(code: string, codeVerifier?: string): Promise<TokenSet>;
  refresh(refreshToken: string): Promise<TokenSet>;
}

export interface BrandSettings {
  clientId: string;
  clientSecret: string;
  redirectUri: string | undefined;
  authUrl: string;
  tokenUrl: string;
  /** Relógio injetável (testes). */
  now?: () => Date;
}

const TEMPO_LIMITE_MS = 15_000;

export async function requestTokens(
  settings: BrandSettings,
  params: Record<string, string>,
): Promise<TokenSet> {
  const corpo = new URLSearchParams({
    ...params,
    client_id: settings.clientId,
    client_secret: settings.clientSecret,
  });
  let res: Response;
  try {
    res = await fetch(settings.tokenUrl, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" },
      body: corpo,
      signal: AbortSignal.timeout(TEMPO_LIMITE_MS),
    });
  } catch {
    throw new OAuthError("unavailable");
  }
  const json: unknown = await res.json().catch(() => null);
  const obj = (json && typeof json === "object" ? json : {}) as Record<string, unknown>;
  if (!res.ok) {
    if (obj["error"] === "invalid_grant") throw new OAuthError("invalid_grant");
    throw new OAuthError(res.status >= 500 ? "unavailable" : "rejected");
  }
  const access = obj["access_token"];
  if (typeof access !== "string" || access.length === 0) throw new OAuthError("rejected");
  const refresh = obj["refresh_token"];
  const expira = typeof obj["expires_in"] === "number" ? obj["expires_in"] : 3600;
  const scope = obj["scope"];
  const agora = settings.now ? settings.now() : new Date();
  return {
    accessToken: access,
    refreshToken: typeof refresh === "string" && refresh.length > 0 ? refresh : null,
    expiresAt: new Date(agora.getTime() + expira * 1000),
    scopes: typeof scope === "string" ? scope.split(/\s+/).filter(Boolean) : null,
  };
}

export function buildAuthorizationUrl(
  settings: BrandSettings,
  scopes: readonly string[],
  extra: Record<string, string>,
): string {
  const url = new URL(settings.authUrl);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("client_id", settings.clientId);
  if (settings.redirectUri) url.searchParams.set("redirect_uri", settings.redirectUri);
  url.searchParams.set("scope", scopes.join(" "));
  for (const [k, v] of Object.entries(extra)) url.searchParams.set(k, v);
  return url.toString();
}
