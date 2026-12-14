// REST /v1 para os Atalhos do iPhone (ADR 0006): GET /v1/ping, GET /v1/due, POST /v1/intake.
// Sempre JSON com `ok`. Sem regras de negócio: tudo vive em domain/ (due.ts, intakes.ts).
import { Hono, type Context } from "hono";
import type { Config } from "../config.js";
import type { Db } from "../db/db.js";
import { answerPrompt, answerPromptBody, serveDue } from "../domain/intakes.js";
import { DomainError } from "../domain/errors.js";
import { localClock, parseDeviceOffset } from "../domain/time.js";
import { errorCode, log } from "../log.js";
import {
  tokenFingerprint,
  verifyShortcutsToken,
  type FailureLimiter,
  type TokenRateLimiter,
} from "./auth.js";

export interface V1Deps {
  config: Config;
  db: Db;
  /** Limitador de falhas de autenticação de /v1 (por IP). */
  failures: FailureLimiter;
  /** Limite de pedidos por token (120 por hora). */
  tokens: TokenRateLimiter;
  clientIp: (c: Context) => string;
  now?: (() => Date) | undefined;
}

const MAX_CORPO = 8 * 1024;
const CAMINHOS = new Set(["/v1/ping", "/v1/due", "/v1/intake"]);

type Estado = 400 | 401 | 404 | 409 | 413 | 415 | 429 | 500;

function falha(c: Context, status: Estado, code: string, message: string): Response {
  return c.json({ ok: false, error: { code, message } }, status);
}

export function createV1(deps: V1Deps): Hono {
  const { config, db } = deps;
  const v1 = new Hono();
  const agora = (): Date => (deps.now ? deps.now() : new Date());

  v1.use("*", async (c, next) => {
    const inicio = Date.now();
    const cabecalho = c.req.header("authorization");
    let resposta: Response | undefined;
    if (!verifyShortcutsToken(cabecalho, config)) {
      const ip = deps.clientIp(c);
      if (deps.failures.isBlocked(ip)) {
        resposta = falha(c, 429, "rate_limited", "Demasiadas tentativas. Tenta daqui a um minuto.");
      } else {
        deps.failures.recordFailure(ip);
        resposta = deps.failures.isBlocked(ip)
          ? falha(c, 429, "rate_limited", "Demasiadas tentativas. Tenta daqui a um minuto.")
          : falha(c, 401, "unauthorized", "Token em falta ou inválido.");
      }
    } else {
      const limite = deps.tokens.consume(tokenFingerprint(cabecalho) ?? "");
      if (!limite.allowed) {
        c.header("Retry-After", String(limite.retryAfterSec));
        resposta = falha(c, 429, "rate_limited", "Limite de pedidos por hora atingido.");
      }
    }
    if (!resposta) {
      await next();
      resposta = c.res;
    }
    log.info("v1.request", {
      method: c.req.method,
      path: CAMINHOS.has(c.req.path) ? c.req.path : "other",
      status: resposta.status,
      duration_ms: Date.now() - inicio,
    });
    return resposta;
  });

  v1.get("/ping", (c) => c.json({ ok: true, message: "Health Hub ligado." }));

  v1.get("/due", async (c) => {
    const source = c.req.query("source") ?? "auto";
    if (source !== "auto" && source !== "manual") {
      return falha(c, 400, "invalid_request", "O parâmetro source tem de ser auto ou manual.");
    }
    const now = agora();
    // Dia e hora locais: Europe/Lisbon, ou o desvio do X-Device-Time (só o desvio; o instante é do servidor).
    const relogio = localClock(now, parseDeviceOffset(c.req.header("x-device-time")));
    const r = await serveDue(
      db,
      { channel: "rest", now },
      { source, localDay: relogio.day, localMinutes: relogio.minutos },
    );
    return c.json({
      ok: true,
      message: r.due ? "Há suplementos para tomar." : "Nada para tomar agora.",
      ...r,
    });
  });

  v1.post("/intake", async (c) => {
    const tipo = c.req.header("content-type") ?? "";
    if (!/^application\/json\s*(;|$)/i.test(tipo)) {
      return falha(
        c,
        415,
        "unsupported_media_type",
        "O pedido tem de ser JSON (application/json).",
      );
    }
    const texto = await c.req.text();
    if (texto.length > MAX_CORPO) {
      return falha(c, 413, "payload_too_large", "O pedido é demasiado grande.");
    }
    let corpo: unknown;
    try {
      corpo = JSON.parse(texto);
    } catch {
      return falha(c, 400, "invalid_request", "O corpo não é JSON válido.");
    }
    const p = answerPromptBody.safeParse(corpo);
    if (!p.success) {
      const partes = p.error.issues.map((i) => `${i.path.join(".") || "corpo"}: ${i.message}`);
      return falha(c, 400, "invalid_request", `Pedido inválido. ${partes.join("; ")}`);
    }
    const now = agora();
    const relogio = localClock(now, parseDeviceOffset(c.req.header("x-device-time")));
    try {
      const r = await answerPrompt(
        db,
        { channel: "rest", now },
        { ...p.data, local_day: relogio.day },
      );
      return c.json({ ok: true, ...r });
    } catch (e) {
      if (e instanceof DomainError) {
        if (e.code === "NOT_FOUND") return falha(c, 404, "prompt_expired", e.message);
        if (e.code === "VALIDATION") return falha(c, 400, "invalid_request", e.message);
        return falha(c, 409, "conflict", e.message);
      }
      throw e;
    }
  });

  v1.all("*", (c) => falha(c, 404, "not_found", "Rota desconhecida."));

  v1.onError((erro, c) => {
    log.error("http.error", { error_code: errorCode(erro), path: "/v1" });
    return falha(c, 500, "internal", "Erro interno. Tenta outra vez dentro de instantes.");
  });

  return v1;
}
