// App Hono: POST /mcp (sem estado, chave fixa), REST /v1 para os Atalhos, /health e 404 nas rotas OAuth.
import { hostHeaderValidation } from "@modelcontextprotocol/hono";
import { createMcpHandler } from "@modelcontextprotocol/server";
import { getConnInfo } from "@hono/node-server/conninfo";
import { Hono, type Context } from "hono";
import type { Config } from "../config.js";
import type { Db } from "../db/db.js";
import type { OnDocumentStored } from "../domain/originals.js";
import type { SearchDeps } from "../domain/archive.js";
import { errorCode, log } from "../log.js";
import type { OriginalStore } from "../store/original-store.js";
import { createMcpServer } from "../mcp/server.js";
import { TOOLS } from "../mcp/tools/index.js";
import {
  createFailureLimiter,
  createTokenRateLimiter,
  verifyMcpCredential,
  type FailureLimiter,
  type TokenRateLimiter,
} from "./auth.js";
import { createDossierRoute } from "./dossier.js";
import { createV1 } from "./v1.js";

export interface AppDeps {
  config: Config;
  db: Db;
  /** Limitador de falhas de autenticação; por omissão, em memória. Injetável nos testes. */
  limiter?: FailureLimiter;
  /** Limitador de falhas de autenticação de /v1 (por IP); por omissão, em memória. */
  v1Limiter?: FailureLimiter;
  /** Limite de pedidos por token dos Atalhos (120 por hora); por omissão, em memória. */
  tokenLimiter?: TokenRateLimiter;
  /** Relógio injetável nas ferramentas (testes). */
  now?: () => Date;
  /** Armazenamento dos originais: construído uma vez (o driver Drive serializa por instância). */
  store?: OriginalStore;
  /** Pesquisa por significado no arquivo (embedder, tempo limite, limiar); só se RAG_ENABLED=true. */
  rag?: SearchDeps;
  /** Gancho "documento guardado"; a leitura (D4) liga-se aqui. */
  onDocumentStored?: OnDocumentStored;
}

const HEALTH_TIMEOUT_MS = 2_000;
const MAX_MCP_BODY_BYTES = 24 * 1024 * 1024;

/** Anfitriões aceites em /mcp: PUBLIC_HOSTNAMES e, fora de produção, localhost. */
export function allowedHostnames(config: Config): string[] {
  const publicos = (config.PUBLIC_HOSTNAMES ?? "")
    .split(",")
    .map((h) => h.trim().toLowerCase())
    .filter((h) => h.length > 0);
  const local =
    config.NODE_ENV === "development" || config.NODE_ENV === "test"
      ? ["localhost", "127.0.0.1", "[::1]"]
      : [];
  return [...publicos, ...local];
}

/** Base pública da api para as ligações do dossiê: https://<primeiro PUBLIC_HOSTNAMES>; em desenvolvimento e testes, localhost. */
export function publicBaseUrl(config: Config): string | undefined {
  const primeiro = allowedHostnames({ ...config, NODE_ENV: "production" })[0];
  if (primeiro) return `https://${primeiro}`;
  return config.NODE_ENV === "development" || config.NODE_ENV === "test"
    ? `http://localhost:${config.PORT}`
    : undefined;
}

/**
 * IP do cliente: o último salto de x-forwarded-for, senão o do socket. A Railway acrescenta o IP
 * real ao fim da lista; tudo o que vem antes pode ser forjado pelo cliente (um IP novo por pedido
 * contornaria o limite), por isso só o salto da direita é de confiança.
 */
function clientIp(c: Context): string {
  const xff = c.req.header("x-forwarded-for")?.split(",").at(-1)?.trim();
  if (xff) return xff;
  try {
    return getConnInfo(c).remote.address ?? "desconhecido";
  } catch {
    return "desconhecido";
  }
}

const MAX_LOG_PARSE_BYTES = 64 * 1024;
const PREFIX_CHARS = 4 * 1024;
const METODO_NO_PREFIXO = /"method"\s*:\s*"([a-z_/]{1,64})"/;

/** Lê no máximo MAX_LOG_PARSE_BYTES + 1 bytes de uma cópia do corpo (sem esperar pelo resto). */
async function lerPrefixo(req: Request): Promise<{ texto: string; completo: boolean }> {
  const reader = req.clone().body?.getReader();
  if (!reader) return { texto: "", completo: true };
  const partes: Uint8Array[] = [];
  let lidos = 0;
  let completo = false;
  while (lidos <= MAX_LOG_PARSE_BYTES) {
    const { done, value } = await reader.read();
    if (done) {
      completo = true;
      break;
    }
    partes.push(value);
    lidos += value.byteLength;
  }
  // Sem await: o cancelamento de um ramo de um tee só resolve quando o outro ramo também acaba.
  void reader.cancel().catch(() => undefined);
  return { texto: Buffer.concat(partes).toString("utf8"), completo };
}

const METODO_VALIDO = /^[a-z_/]+$/;
const ERA_VALIDA = /^[0-9A-Za-z._-]{1,32}$/;

function metodoSeguro(m: unknown): string {
  return typeof m === "string" && m.length <= 64 && METODO_VALIDO.test(m) ? m : "invalid";
}

/**
 * Regista o método JSON-RPC (nunca os parâmetros) e a versão do protocolo, para o passo 14 do guia
 * do iPhone. Lê uma cópia do corpo; qualquer falha ao ler ou ao interpretar dá 'invalid'.
 */
async function logMcpRequest(req: Request): Promise<void> {
  let method = "invalid";
  let count: number | undefined;
  try {
    const { texto, completo } = await lerPrefixo(req);
    if (completo) {
      const corpo: unknown = JSON.parse(texto);
      if (Array.isArray(corpo)) {
        count = corpo.length;
        method = metodoSeguro((corpo[0] as { method?: unknown } | undefined)?.method);
      } else {
        method = metodoSeguro((corpo as { method?: unknown } | null)?.method);
      }
    } else {
      // Corpo grande (upload): só o início, o `method` vem antes dos parâmetros.
      method = metodoSeguro(METODO_NO_PREFIXO.exec(texto.slice(0, PREFIX_CHARS))?.[1]);
    }
  } catch {
    // corpo ilegível: fica 'invalid'
  }
  const era = req.headers.get("mcp-protocol-version");
  log.info("mcp.request", {
    method,
    ...(count !== undefined ? { count } : {}),
    ...(era !== null ? { era: ERA_VALIDA.test(era) ? era : "invalid" } : {}),
  });
}

const CAMINHOS_LOG = new Set([
  "/mcp",
  "/health",
  "/v1/ping",
  "/v1/due",
  "/v1/intake",
  "/v1/documents",
]);

/** Nunca regista a ligação assinada do dossiê (`/v1/dossier/<token>`): normaliza, e o resto vai como "other". */
function caminhoParaLog(path: string): string {
  if (path.startsWith("/v1/dossier/")) return "/v1/dossier/:token";
  return CAMINHOS_LOG.has(path) ? path : "other";
}

export function createApp(deps: AppDeps): Hono {
  const { config, db } = deps;
  const limiter = deps.limiter ?? createFailureLimiter();
  const app = new Hono();
  // A ligação do dossiê é assinada (HMAC): não usa o token dos Atalhos. Tem de vir antes de /v1.
  app.route(
    "/v1/dossier",
    createDossierRoute({
      db,
      linkKey: config.DOSSIER_LINK_KEY,
      failures: createFailureLimiter(),
      clientIp,
      now: deps.now,
    }),
  );
  app.route(
    "/v1",
    createV1({
      config,
      db,
      failures: deps.v1Limiter ?? createFailureLimiter(),
      tokens: deps.tokenLimiter ?? createTokenRateLimiter(),
      clientIp,
      now: deps.now,
      store: deps.store,
      onDocumentStored: deps.onDocumentStored,
    }),
  );

  const mcp = createMcpHandler(
    () =>
      createMcpServer({
        db,
        store: deps.store,
        rag: deps.rag,
        onDocumentStored: deps.onDocumentStored,
        ouraEnabled: config.OURA_ENABLED,
        dossier: { linkKey: config.DOSSIER_LINK_KEY, baseUrl: publicBaseUrl(config) },
        ...(deps.now ? { now: deps.now } : {}),
      }),
    {
      logger: {},
      // upload_document leva até 16 MiB em base64 (cerca de 21,4 MiB) dentro do JSON-RPC.
      maxRequestBodySize: MAX_MCP_BODY_BYTES,
      onerror: (e) => log.warn("mcp.error", { error_code: e.name }),
    },
  );

  const hosts = allowedHostnames(config);
  if (hosts.length > 0) app.use("/mcp", hostHeaderValidation(hosts));

  app.get("/health", async (c) => {
    try {
      const sinal = AbortSignal.timeout(HEALTH_TIMEOUT_MS);
      await Promise.race([
        db.query("select 1"),
        new Promise((_, reject) =>
          sinal.addEventListener("abort", () => reject(new Error("timeout")), { once: true }),
        ),
      ]);
      return c.json({ ok: true });
    } catch {
      return c.json({ ok: false }, 503);
    }
  });

  // OAuth é só o plano B: estas rotas têm de dar 404 para o cliente não tentar o fluxo.
  app.all("/.well-known/oauth-*", (c) => c.json({ error: "not_found" }, 404));

  app.on(["GET", "DELETE"], "/mcp", (c) => {
    c.header("Allow", "POST");
    return c.json({ error: "method_not_allowed" }, 405);
  });

  app.post("/mcp", async (c) => {
    const ip = clientIp(c);
    // A credencial verifica-se primeiro: uma chave válida nunca é bloqueada, só as falhas contam.
    if (!verifyMcpCredential(c.req.header("authorization"), config)) {
      if (limiter.isBlocked(ip)) {
        log.warn("mcp.auth", { result: "rate_limited", status: 429 });
        return c.json({ error: "too_many_requests" }, 429);
      }
      limiter.recordFailure(ip);
      const bloqueado = limiter.isBlocked(ip);
      log.warn("mcp.auth", { result: "unauthorized", status: bloqueado ? 429 : 401 });
      return bloqueado
        ? c.json({ error: "too_many_requests" }, 429)
        : c.json({ error: "unauthorized" }, 401);
    }
    const tamanho = Number(c.req.header("content-length") ?? 0);
    if (tamanho > MAX_MCP_BODY_BYTES) {
      return c.json({ error: "payload_too_large" }, 413);
    }
    await logMcpRequest(c.req.raw);
    return mcp.fetch(c.req.raw);
  });

  // Sem isto o Hono faz console.error(err) com a mensagem completa (QR3): só o código estável.
  app.onError((erro, c) => {
    log.error("http.error", { error_code: errorCode(erro), path: caminhoParaLog(c.req.path) });
    return c.json({ error: "internal" }, 500);
  });

  app.notFound((c) => c.json({ error: "not_found" }, 404));

  log.debug("app.created", { count: TOOLS.length });
  return app;
}
