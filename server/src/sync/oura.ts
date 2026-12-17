// Cliente da API de dados da Oura (v2): paginação por `next_token`, limite de taxa e backoff em 429.
// Nunca se regista nem se propaga o corpo das respostas (dados de saúde): os erros levam só um código.
//
// Parâmetros de data (ADR 0004, decisão de 15/12/2026): os endpoints diários e o `sleep`/`workout` usam
// `start_date`/`end_date` (AAAA-MM-DD); o `heartrate` usa `start_datetime`/`end_datetime` (ISO 8601).
// ASSUNÇÃO A CONFIRMAR NO PRIMEIRO USO REAL: o `end_date` é inclusivo. Por isso quem sincroniza pede
// sempre `end_date` = dia seguinte ao último dia que interessa: funciona nas duas hipóteses.

export const OURA_API_URL = "https://api.ouraring.com";
/** Cabeçalho obrigatório da Oura em todos os pedidos. */
export const OURA_USER_AGENT = "health-hub";

/** Coleções paginadas. A chave é o nome guardado em `arquivo.raw_sync.endpoint`. */
export const OURA_COLLECTIONS = {
  sleep: "/v2/usercollection/sleep",
  daily_sleep: "/v2/usercollection/daily_sleep",
  daily_readiness: "/v2/usercollection/daily_readiness",
  daily_spo2: "/v2/usercollection/daily_spo2",
  daily_activity: "/v2/usercollection/daily_activity",
  daily_stress: "/v2/usercollection/daily_stress",
  workout: "/v2/usercollection/workout",
} as const;
export type OuraCollection = keyof typeof OURA_COLLECTIONS;

/** `heartrate` fica adiado (ADR 0004), mas o cliente conhece o seu formato de datas. */
export const OURA_HEARTRATE_PATH = "/v2/usercollection/heartrate";

/** Limite documentado: 5000 pedidos em 5 minutos. */
export const MAX_REQUESTS_PER_WINDOW = 5000;
const JANELA_LIMITE_MS = 300_000;
const MAX_TENTATIVAS = 5;
const BACKOFF_BASE_MS = 1_000;
const BACKOFF_MAX_MS = 60_000;
const TEMPO_LIMITE_PEDIDO_MS = 20_000;
/** Salvaguarda contra uma paginação que nunca acaba. */
const MAX_PAGINAS = 2_000;

export type OuraApiErrorCode =
  "unauthorized" | "forbidden" | "rate_limited" | "unavailable" | "rejected" | "bad_response";

/** Falha ao falar com a Oura. A mensagem é fixa: nunca leva o corpo da resposta. */
export class OuraApiError extends Error {
  readonly code: OuraApiErrorCode;
  constructor(code: OuraApiErrorCode) {
    super(`oura: ${code}`);
    this.name = "OuraApiError";
    this.code = code;
  }
}

export interface OuraClientOptions {
  baseUrl?: string;
  /** Access token válido (chamado antes de cada pedido: um backfill longo pode atravessar um refresh). */
  getToken: () => Promise<string>;
  fetch?: typeof fetch;
  /** Relógio e espera injetáveis (testes). */
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  maxRequestsPerWindow?: number;
  /** Teto de cada espera de backoff ou de Retry-After (o job usa-o para não gastar o orçamento). */
  maxEsperaMs?: number;
}

export interface OuraPage {
  endpoint: OuraCollection;
  /** O corpo da resposta tal como veio (vai para o arquivo). */
  raw: unknown;
  records: unknown[];
}

/** Dias locais AAAA-MM-DD; `end` segue a assunção de `end_date` inclusivo (ver cabeçalho do ficheiro). */
export interface OuraDateRange {
  start: string;
  end: string;
}

export interface OuraClient {
  /** Todas as páginas de uma coleção no intervalo, pela ordem em que a Oura as devolve. */
  pages(endpoint: OuraCollection, range: OuraDateRange): AsyncGenerator<OuraPage>;
  /** Frequência cardíaca (instantes ISO 8601). Não usada na sincronização (adiada); fixa o contrato. */
  heartrate(range: { startDatetime: string; endDatetime: string }): AsyncGenerator<unknown[]>;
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

export function createOuraClient(opts: OuraClientOptions): OuraClient {
  const base = (opts.baseUrl ?? OURA_API_URL).replace(/\/+$/, "");
  const doFetch = opts.fetch ?? fetch;
  const agora = opts.now ?? Date.now;
  const esperar = opts.sleep ?? dormir;
  const limite = opts.maxRequestsPerWindow ?? MAX_REQUESTS_PER_WINDOW;
  const recentes: number[] = [];
  let pedidos = 0;

  /** Espera até haver folga na janela deslizante de 5 minutos. */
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
          headers: {
            authorization: `Bearer ${token}`,
            accept: "application/json",
            "user-agent": OURA_USER_AGENT,
          },
          signal: AbortSignal.timeout(TEMPO_LIMITE_PEDIDO_MS),
        });
      } catch {
        // Rede ou tempo esgotado: tenta outra vez, com backoff.
      }
      let falha: OuraApiErrorCode | null = null;
      let espera = Math.min(BACKOFF_BASE_MS * 2 ** (tentativa - 1), BACKOFF_MAX_MS);
      if (res === null) falha = "unavailable";
      else if (res.status === 429) {
        falha = "rate_limited";
        espera = esperaRetryAfter(res.headers.get("retry-after")) ?? espera;
      } else if (res.status >= 500) falha = "unavailable";
      else if (res.status === 401) throw new OuraApiError("unauthorized");
      // 403: sem subscrição (Membership) ativa, scope em falta ou acesso revogado.
      else if (res.status === 403) throw new OuraApiError("forbidden");
      else if (!res.ok) throw new OuraApiError("rejected");
      if (falha === null && res !== null) {
        try {
          return await res.json();
        } catch {
          throw new OuraApiError("bad_response");
        }
      }
      if (falha === null || tentativa >= MAX_TENTATIVAS)
        throw new OuraApiError(falha ?? "unavailable");
      await res?.body?.cancel().catch(() => undefined);
      await esperar(Math.min(espera, opts.maxEsperaMs ?? Infinity));
    }
  }

  /** Páginas de um endpoint, por `next_token`; cada página é `{ data: [...], next_token }`. */
  async function* paginar(
    path: string,
    datas: Record<string, string>,
  ): AsyncGenerator<{ raw: unknown; records: unknown[] }> {
    let token: string | null = null;
    const vistos = new Set<string>();
    for (let n = 0; n < MAX_PAGINAS; n++) {
      const params: Record<string, string> = { ...datas };
      if (token !== null) params["next_token"] = token;
      const raw = await pedir(path, params);
      const obj = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : null;
      const records = obj?.["data"];
      if (!Array.isArray(records)) throw new OuraApiError("bad_response");
      yield { raw, records };
      const proximo = obj?.["next_token"];
      if (typeof proximo !== "string" || proximo.length === 0) return;
      if (vistos.has(proximo)) throw new OuraApiError("bad_response");
      vistos.add(proximo);
      token = proximo;
    }
    throw new OuraApiError("bad_response");
  }

  return {
    async *pages(endpoint, range) {
      for await (const p of paginar(OURA_COLLECTIONS[endpoint], {
        start_date: range.start,
        end_date: range.end,
      })) {
        yield { endpoint, ...p };
      }
    },
    async *heartrate(range) {
      for await (const p of paginar(OURA_HEARTRATE_PATH, {
        start_datetime: range.startDatetime,
        end_datetime: range.endDatetime,
      })) {
        yield p.records;
      }
    },
    requestCount: () => pedidos,
  };
}
