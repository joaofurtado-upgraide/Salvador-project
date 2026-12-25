// GET /v1/dossier/:token: devolve o PDF do dossiê. A autorização é a própria ligação assinada
// (HMAC, 15 minutos), não o token dos Atalhos. Qualquer falha (sem chave configurada, ligação
// inválida, expirada ou dossiê limpo) dá o mesmo 404, para não revelar nada.
import { Hono, type Context } from "hono";
import type { Db } from "../db/db.js";
import { readDossierByToken } from "../domain/dossier/build.js";
import { log } from "../log.js";
import type { FailureLimiter } from "./auth.js";

export interface DossierRouteDeps {
  db: Db;
  linkKey: string | undefined;
  /** Falhas por IP (ligações inválidas), à parte do limitador dos Atalhos. */
  failures: FailureLimiter;
  clientIp: (c: Context) => string;
  now?: (() => Date) | undefined;
}

export function createDossierRoute(deps: DossierRouteDeps): Hono {
  const r = new Hono();

  r.get("/:token", async (c) => {
    const naoEncontrado = () => c.json({ ok: false, error: { code: "not_found" } }, 404);
    if (!deps.linkKey) {
      log.info("dossier.request", { status: 404, result: "disabled" });
      return naoEncontrado();
    }
    const ip = deps.clientIp(c);
    if (deps.failures.isBlocked(ip)) {
      log.warn("dossier.request", { status: 429, result: "rate_limited" });
      return c.json({ ok: false, error: { code: "rate_limited" } }, 429);
    }
    const agora = deps.now ? deps.now() : new Date();
    const d = await readDossierByToken(deps.db, deps.linkKey, c.req.param("token"), agora);
    if (!d) {
      deps.failures.recordFailure(ip);
      log.info("dossier.request", { status: 404, result: "invalid" });
      return naoEncontrado();
    }
    log.info("dossier.request", { status: 200, result: "ok", size_bytes: d.pdf.length });
    return new Response(new Uint8Array(d.pdf), {
      status: 200,
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `inline; filename="health-hub-dossier-${d.language}-${d.to_day}.pdf"`,
        "Content-Length": String(d.pdf.length),
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  });

  return r;
}
