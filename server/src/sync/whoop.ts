// Cliente da API de dados da Whoop (v2): paginação por `nextToken`, limite de taxa e backoff em 429.
// Nunca se regista nem se propaga o corpo das respostas (dados de saúde): os erros levam só um código.

export const WHOOP_API_URL = "https://api.prod.whoop.com/developer";

/** Endpoints de coleções (paginados). A chave é o nome guardado em `arquivo.raw_sync.endpoint`. */
export const WHOOP_COLLECTIONS = {
  cycle: "/v2/cycle",
  recovery: "/v2/recovery",
  sleep: "/v2/activity/sleep",
  workout: "/v2/activity/workout",
} as const;
export type WhoopCollection = keyof typeof WHOOP_COLLECTIONS;
export const WHOOP_BODY_PATH = "/v2/user/measurement/body";

/** Máximo de registos por página que a Whoop aceita. */
export const PAGE_SIZE = 25;
/** Limite documentado: 100 pedidos por minuto. */
export const MAX_REQUESTS_PER_MINUTE = 100;
const JANELA_LIMITE_MS = 60_000;
const MAX_TENTATIVAS = 5;
const BACKOFF_BASE_MS = 1_000;
const BACKOFF_MAX_MS = 60_000;
const TEMPO_LIMITE_PEDIDO_MS = 20_000;
/** Salvaguarda contra uma paginação que nunca acaba. */
const MAX_PAGINAS = 2_000;

export type WhoopApiErrorCode =
  "unauthorized" | "rate_limited" | "unavailable" | "rejected" | "bad_response";

/** Falha ao falar com a Whoop. A mensagem é fixa: nunca leva o corpo da resposta. */
export class WhoopApiError extends Error {
  readonly code: WhoopApiErrorCode;
  constructor(code: WhoopApiErrorCode) {
    super(`whoop: ${code}`);
    this.name = "WhoopApiError";
    this.code = code;
  }
}

export interface WhoopClientOptions {
  baseUrl?: string;
  /** Access token válido (chamado antes de cada pedido: um backfill longo pode atravessar um refresh). */
  getToken: () => Promise<string>;
  fetch?: typeof fetch;
  /** Relógio e espera injetáveis (testes). */
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  maxRequestsPerMinute?: number;
  /** Teto de cada espera de backoff ou de Retry-After (o job usa-o para não gastar o orçamento). */
  maxEsperaMs?: number;
}

export interface WhoopPage {
  endpoint: WhoopCollection;
  /** O corpo da resposta tal como veio (vai para o arquivo). */
  raw: unknown;
  records: unknown[];
}

export interface WhoopRange {
  /** ISO 8601 (UTC). */
  start: string;
  end: string;
}

export interface WhoopClient {
  /** Todas as páginas de uma coleção no intervalo, pela ordem em que a Whoop as devolve. */
  pages(endpoint: WhoopCollection, range: WhoopRange): AsyncGenerator<WhoopPage>;
  /** Medidas do corpo (um objeto, sem paginação). */
  bodyMeasurement(): Promise<unknown>;
  /** Pedidos feitos (inclui repetições). */
  requestCount(): number;
}

const dormir = (ms: number) => new Promise<void>((ok) => setTimeout(ok, ms));

function esperaRetryAfter(valor: string | null): number | null {
  if (valor === null) return null;
  const s = Number(valor);
  if (!Number.isFinite(s) || s < 0) return null;
  return Math.min(s * 1000, BACKOFF_MAX_MS);
}

export function createWhoopClient(opts: WhoopClientOptions): WhoopClient {
  const base = (opts.baseUrl ?? WHOOP_API_URL).replace(/\/+$/, "");
  const doFetch = opts.fetch ?? fetch;
  const agora = opts.now ?? Date.now;
  const esperar = opts.sleep ?? dormir;
  const limite = opts.maxRequestsPerMinute ?? MAX_REQUESTS_PER_MINUTE;
  const recentes: number[] = [];
  let pedidos = 0;

  /** Espera até haver folga na janela deslizante de 1 minuto. */
  async function respeitarLimite(): Promise<void> {
    for (;;) {
      const t = agora();
      while (recentes.length > 0 && (recentes[0] as number) <= t - JANELA_LIMITE_MS)
        recentes.shift();
      if (recentes.length < limite) {
        recentes.push(t);
        return;
      }
      await esperar((recentes[0] as number) + JANELA_LIMITE_MS - t);
    }
  }

  async function pedir(path: string, params: Record<string, string>): Promise<unknown> {
    const url = new URL(base + path);
    for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
    for (let tentativa = 1; ; tentativa++) {
      await respeitarLimite();
      pedidos++;
      const token = await opts.getToken(); // erros de ligação (needs_relogin, etc.) sobem tal como são
      let res: Response | null = null;
      try {
        res = await doFetch(url, {
          headers: { authorization: `Bearer ${token}`, accept: "application/json" },
          signal: AbortSignal.timeout(TEMPO_LIMITE_PEDIDO_MS),
        });
      } catch {
        // Rede ou tempo esgotado: tenta outra vez, com backoff.
      }
      let falha: WhoopApiErrorCode | null = null;
      let espera = Math.min(BACKOFF_BASE_MS * 2 ** (tentativa - 1), BACKOFF_MAX_MS);
      if (res === null) falha = "unavailable";
      else if (res.status === 429) {
        falha = "rate_limited";
        espera = esperaRetryAfter(res.headers.get("retry-after")) ?? espera;
      } else if (res.status >= 500) falha = "unavailable";
      else if (res.status === 401 || res.status === 403) throw new WhoopApiError("unauthorized");
      else if (!res.ok) throw new WhoopApiError("rejected");
      if (falha === null && res !== null) {
        try {
          return await res.json();
        } catch {
          throw new WhoopApiError("bad_response");
        }
      }
      if (falha === null || tentativa >= MAX_TENTATIVAS)
        throw new WhoopApiError(falha ?? "unavailable");
      await res?.body?.cancel().catch(() => undefined);
      await esperar(Math.min(espera, opts.maxEsperaMs ?? Infinity));
    }
  }

  return {
    async *pages(endpoint, range) {
      const path = WHOOP_COLLECTIONS[endpoint];
      let token: string | null = null;
      const vistos = new Set<string>();
      for (let n = 0; n < MAX_PAGINAS; n++) {
        const params: Record<string, string> = {
          limit: String(PAGE_SIZE),
          start: range.start,
          end: range.end,
        };
        if (token !== null) params["nextToken"] = token;
        const raw = await pedir(path, params);
        const obj = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : null;
        const records = obj?.["records"];
        if (!Array.isArray(records)) throw new WhoopApiError("bad_response");
        yield { endpoint, raw, records };
        const proximo = obj?.["next_token"];
        if (typeof proximo !== "string" || proximo.length === 0) return;
        if (vistos.has(proximo)) throw new WhoopApiError("bad_response");
        vistos.add(proximo);
        token = proximo;
      }
      throw new WhoopApiError("bad_response");
    },
    bodyMeasurement: () => pedir(WHOOP_BODY_PATH, {}),
    requestCount: () => pedidos,
  };
}
