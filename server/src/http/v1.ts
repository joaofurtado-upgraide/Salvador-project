// REST /v1 para os Atalhos do iPhone (ADR 0006): GET /v1/ping, GET /v1/due, POST /v1/intake.
// Sempre JSON com `ok`. Sem regras de negócio: tudo vive em domain/ (due.ts, intakes.ts).
import { Hono, type Context } from "hono";
import { bodyLimit } from "hono/body-limit";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { Config } from "../config.js";
import type { Db } from "../db/db.js";
import { answerPrompt, answerPromptBody, serveDue } from "../domain/intakes.js";
import { DomainError } from "../domain/errors.js";
import {
  ingestOriginal,
  PayloadTooLargeError,
  UnsupportedMediaError,
  type IngestedOriginal,
  type OnDocumentStored,
} from "../domain/originals.js";
import { localClock, parseDeviceOffset } from "../domain/time.js";
import { errorCode, log } from "../log.js";
import { sniffMime } from "../domain/mime.js";
import { MAX_ORIGINAL_BYTES, StoreError, type OriginalStore } from "../store/original-store.js";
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
  /** Armazenamento dos originais (POST /v1/documents). */
  store?: OriginalStore | undefined;
  /** Gancho "documento guardado"; a leitura liga-se aqui. */
  onDocumentStored?: OnDocumentStored | undefined;
}

const MAX_CORPO = 8 * 1024;
const CAMINHOS = new Set(["/v1/ping", "/v1/due", "/v1/intake", "/v1/documents"]);
// Um ficheiro até 25 MB; um lote de fotografias pode somar mais (até 20 ficheiros, 64 MiB no total).
const MAX_CORPO_DOCUMENTOS = 64 * 1024 * 1024;
const MAX_FICHEIROS = 20;
const MENSAGEM_ARMAZENAMENTO = "Não consegui guardar agora. Tenta outra vez daqui a pouco.";

type Estado = 400 | 503 | 401 | 404 | 409 | 413 | 415 | 429 | 500;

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

  v1.post(
    "/documents",
    bodyLimit({
      maxSize: MAX_CORPO_DOCUMENTOS,
      onError: (c) => falha(c, 413, "payload_too_large", "O pedido é demasiado grande."),
    }),
    async (c) => {
      const store = deps.store;
      if (!store) throw new Error("store_not_configured");
      const tipo = c.req.header("content-type") ?? "";
      if (!/^multipart\/form-data\s*;/i.test(tipo)) {
        return falha(
          c,
          415,
          "unsupported_media_type",
          "O pedido tem de ser multipart/form-data, com o ficheiro no campo file.",
        );
      }
      let form: FormData;
      try {
        form = await c.req.formData();
      } catch {
        return falha(c, 400, "invalid_request", "O corpo não é um multipart válido.");
      }
      const ficheiros = form.getAll("file").filter((v): v is File => typeof v !== "string");
      if (ficheiros.length === 0) {
        return falha(c, 400, "invalid_request", "Falta o ficheiro (campo file).");
      }
      if (ficheiros.length > MAX_FICHEIROS) {
        return falha(c, 400, "invalid_request", `No máximo ${MAX_FICHEIROS} ficheiros por pedido.`);
      }
      const campoLote = form.get("batch_id");
      if (campoLote !== null && !z.uuid().safeParse(campoLote).success) {
        return falha(c, 400, "invalid_request", "batch_id tem de ser um UUID.");
      }
      if (ficheiros.some((f) => f.size > MAX_ORIGINAL_BYTES)) {
        return falha(c, 413, "payload_too_large", "Um ficheiro excede o máximo de 25 MB.");
      }
      // Vários ficheiros no mesmo pedido são sempre um só documento lógico.
      const batchId =
        typeof campoLote === "string" ? campoLote : ficheiros.length > 1 ? randomUUID() : undefined;
      // Valida todos antes de guardar algum: um lote não fica meio gravado por um tipo inválido.
      const conteudos = await Promise.all(
        ficheiros.map(async (f) => new Uint8Array(await f.arrayBuffer())),
      );
      if (conteudos.some((b) => b.byteLength > 0 && sniffMime(b) === null)) {
        return falha(c, 415, "unsupported_media_type", new UnsupportedMediaError().message);
      }
      if (conteudos.some((b) => b.byteLength === 0)) {
        return falha(c, 400, "invalid_request", "Há um ficheiro vazio.");
      }
      const now = agora();
      const resultados: IngestedOriginal[] = [];
      try {
        for (const [n, f] of ficheiros.entries()) {
          resultados.push(
            await ingestOriginal(
              db,
              store,
              { channel: "rest", now },
              {
                bytes: conteudos[n] as Uint8Array<ArrayBuffer>,
                ...(f.name ? { filename: f.name.slice(0, 255) } : {}),
                mimeType: f.type || "application/octet-stream",
                origin: "atalho",
                ...(batchId ? { batchId } : {}),
              },
              { onDocumentStored: deps.onDocumentStored },
            ),
          );
        }
      } catch (e) {
        if (e instanceof StoreError) {
          log.error("documents.store_failed", { error_code: e.code });
          c.header("Retry-After", "30");
          return falha(c, 503, "storage_unavailable", MENSAGEM_ARMAZENAMENTO);
        }
        if (e instanceof UnsupportedMediaError) {
          return falha(c, 415, "unsupported_media_type", e.message);
        }
        if (e instanceof PayloadTooLargeError) {
          return falha(c, 413, "payload_too_large", e.message);
        }
        if (e instanceof DomainError) return falha(c, 400, "invalid_request", e.message);
        throw e;
      }
      const primeiro = resultados[0] as IngestedOriginal;
      const duplicate = resultados.every((r) => r.duplicate);
      return c.json({
        ok: true,
        document_id: primeiro.document_id,
        status: primeiro.status,
        duplicate,
        pages: resultados.length,
        message: duplicate
          ? "Já existia."
          : primeiro.status === "read_error"
            ? "Guardado, mas o PDF tem palavra-passe e não o consigo ler."
            : "Guardado. Vou ler e aviso no Claude.",
      });
    },
  );

  v1.all("*", (c) => falha(c, 404, "not_found", "Rota desconhecida."));

  v1.onError((erro, c) => {
    log.error("http.error", { error_code: errorCode(erro), path: "/v1" });
    return falha(c, 500, "internal", "Erro interno. Tenta outra vez dentro de instantes.");
  });

  return v1;
}
