// Ligações OAuth às marcas (sistema.connection). Os tokens chegam e saem encriptados da base de dados.
import { z } from "zod";
import type { Db, Queryable } from "../db/db.js";
import { decryptSecret, encryptSecret } from "../oauth/crypto.js";
import { OAuthError, type Brand, type TokenSet } from "../oauth/provider.js";
import { log } from "../log.js";
import { runWrite, writeAudit, type WriteResult } from "./audit.js";
import { DomainError } from "./errors.js";
import { agora, type Ctx } from "./types.js";

export type ConnectionStatus = "connected" | "needs_relogin" | "disconnected";

/** Faltam menos do que isto para expirar: renova-se. */
export const REFRESH_MARGIN_MS = 5 * 60_000;
// Espaço de nomes dos advisory locks (par de inteiros: espaço, hash da marca).
const LOCK_NS = 4170;

const brandSchema = z.enum(["whoop", "oura"]);

const saveInput = z.strictObject({
  brand: brandSchema,
  scopes: z.array(z.string().min(1)),
  accessTokenEnc: z.instanceof(Buffer),
  refreshTokenEnc: z.instanceof(Buffer),
  expiresAt: z.date(),
});

/** Liga (ou religa) uma marca: substitui os tokens e volta a `connected`. */
export function saveConnection(
  db: Db,
  ctx: Ctx,
  key: Buffer,
  brand: Brand,
  tokens: TokenSet & { refreshToken: string },
  fallbackScopes: readonly string[],
): Promise<void> {
  return runWrite(
    db,
    ctx,
    {
      action: "connect_brand",
      entity: "connection",
      schema: saveInput,
      entityIdOf: (i) => i.brand,
      async run(tx, i) {
        await tx.query(
          `insert into sistema.connection
             (brand, status, scopes, access_token_enc, refresh_token_enc, expires_at, created_at, updated_at)
           values ($1, 'connected', $2, $3, $4, $5, $6, $6)
           on conflict (brand) do update set
             status = 'connected', scopes = excluded.scopes,
             access_token_enc = excluded.access_token_enc,
             refresh_token_enc = excluded.refresh_token_enc,
             expires_at = excluded.expires_at, updated_at = excluded.updated_at`,
          [i.brand, i.scopes, i.accessTokenEnc, i.refreshTokenEnc, i.expiresAt, agora(ctx)],
        );
        return {
          result: undefined,
          entityId: i.brand,
          fields: ["status", "scopes", "access_token", "refresh_token", "expires_at"],
        };
      },
    },
    {
      brand,
      scopes: tokens.scopes ?? [...fallbackScopes],
      accessTokenEnc: encryptSecret(key, tokens.accessToken),
      refreshTokenEnc: encryptSecret(key, tokens.refreshToken),
      expiresAt: tokens.expiresAt,
    },
  );
}

interface ConnectionRow {
  status: ConnectionStatus;
  access_token_enc: Buffer | null;
  refresh_token_enc: Buffer | null;
  expires_at: Date | null;
}

const SELECT_CONNECTION = `select status, access_token_enc, refresh_token_enc, expires_at
                             from sistema.connection where brand = $1`;

export function precisaDeReligar(brand: Brand): DomainError {
  return new DomainError(
    "INVALID_STATE",
    `A ligação à ${brand === "whoop" ? "Whoop" : "Oura"} precisa de ser refeita (correr oauth:connect ${brand}).`,
  );
}

function valida(row: ConnectionRow | undefined, agoraMs: number): boolean {
  if (!row || row.status !== "connected" || !row.access_token_enc || !row.expires_at) return false;
  return row.expires_at.getTime() - agoraMs > REFRESH_MARGIN_MS;
}

export type RefreshOutcome = { kind: "ok"; accessToken: string } | { kind: "needs_relogin" };

const refreshSchema = z.strictObject({ brand: brandSchema });

/**
 * Devolve o access token da marca, renovando-o se faltarem menos de 5 minutos. Sem ligação, desligada
 * ou em `needs_relogin` devolve `needs_relogin` sem escrever nada.
 * A renovação corre numa transação com advisory lock por marca (nunca dois refresh em paralelo) e
 * grava o refresh token novo antes de devolver (commit antes do return). Se essa transação falhar
 * depois de a marca responder, os tokens novos gravam-se à parte (`resgatarTokens`). A linha 'ok' da auditoria
 * grava-se depois do commit: a Whoop invalida o refresh token antigo a cada refresh, por isso uma
 * falha da auditoria não pode desfazer os tokens novos (obrigaria a novo login). `invalid_grant` passa a
 * ligação a `needs_relogin` (e essa alteração fica gravada).
 */
export async function getFreshAccessToken(
  db: Db,
  ctx: Ctx,
  key: Buffer,
  brand: Brand,
  refresh: (refreshToken: string) => Promise<TokenSet>,
): Promise<RefreshOutcome> {
  const agoraMs = agora(ctx).getTime();
  // Caminho rápido, sem lock nem auditoria: token ainda válido.
  const previa = (await db.query<ConnectionRow>(SELECT_CONNECTION, [brand])).rows[0];
  if (valida(previa, agoraMs) && previa?.access_token_enc) {
    try {
      return { kind: "ok", accessToken: decryptSecret(key, previa.access_token_enc) };
    } catch {
      // Chave trocada ou valor alterado: segue para o caminho com lock, que marca needs_relogin.
    }
  }
  // Sem ligação ou já a precisar de novo login: responde logo, sem lock nem auditoria (o job
  // bate aqui de 15 em 15 minutos e não pode encher o audit_log de linhas 'rejected').
  if (!previa || previa.status !== "connected") return { kind: "needs_relogin" };
  // Tokens novos já recebidos da marca, para o resgate se a transação falhar depois do refresh.
  let resgate: { valores: unknown[]; anterior: Buffer; accessToken: string } | undefined;
  const renovar = async (
    tx: Queryable,
    i: z.output<typeof refreshSchema>,
  ): Promise<WriteResult<RefreshOutcome>> => {
    await tx.query("select pg_advisory_xact_lock($1, hashtext($2))", [LOCK_NS, i.brand]);
    const row = (await tx.query<ConnectionRow>(SELECT_CONNECTION, [i.brand])).rows[0];
    if (!row || row.status !== "connected") throw precisaDeReligar(i.brand);
    const relogin = async (): Promise<WriteResult<RefreshOutcome>> => {
      await marcarPrecisaDeLogin(tx, i.brand, agora(ctx));
      return { result: { kind: "needs_relogin" }, entityId: i.brand, fields: ["status"] };
    };
    let refreshToken: string;
    try {
      // Outro processo pode ter renovado enquanto esperávamos pelo lock.
      if (valida(row, agoraMs) && row.access_token_enc) {
        return {
          result: { kind: "ok", accessToken: decryptSecret(key, row.access_token_enc) },
          entityId: i.brand,
          fields: [],
        };
      }
      if (!row.refresh_token_enc) return await relogin();
      refreshToken = decryptSecret(key, row.refresh_token_enc);
    } catch {
      return await relogin();
    }
    let tokens: TokenSet;
    try {
      tokens = await refresh(refreshToken);
    } catch (e) {
      if (e instanceof OAuthError && e.code === "invalid_grant") return await relogin();
      throw e;
    }
    const valores = [
      i.brand,
      encryptSecret(key, tokens.accessToken),
      encryptSecret(key, tokens.refreshToken ?? refreshToken),
      tokens.expiresAt,
      tokens.scopes,
      agora(ctx),
    ];
    resgate = { valores, anterior: row.refresh_token_enc, accessToken: tokens.accessToken };
    await tx.query(
      `update sistema.connection
          set access_token_enc = $2, refresh_token_enc = $3, expires_at = $4,
              scopes = coalesce($5::text[], scopes), updated_at = $6
        where brand = $1`,
      valores,
    );
    return {
      result: { kind: "ok", accessToken: tokens.accessToken },
      entityId: i.brand,
      fields: ["access_token", "refresh_token", "expires_at"],
    };
  };
  let campos: string[] = [];
  let resultado: RefreshOutcome;
  try {
    resultado = await runWrite<typeof refreshSchema, RefreshOutcome>(
      db,
      ctx,
      {
        action: "refresh_connection",
        entity: "connection",
        schema: refreshSchema,
        entityIdOf: (i) => i.brand,
        // A linha 'ok' vai depois do commit (ver acima); falhas e rejeições continuam auditadas.
        skipOkAudit: true,
        async run(tx, i) {
          const r = await renovar(tx, i);
          campos = r.fields;
          return r;
        },
      },
      { brand },
    );
  } catch (erro) {
    if (!resgate || !(await resgatarTokens(db, resgate))) throw erro;
    // A marca já trocou o refresh token: sem isto a ligação exigia novo login.
    log.warn("connection.tokens_rescued", { result: "ok" });
    try {
      await writeAudit(db, ctx, {
        action: "refresh_connection",
        entity: "connection",
        entityId: brand,
        fields: ["access_token", "refresh_token", "expires_at", "status"],
        result: "ok",
      });
    } catch {
      log.error("audit.write_failed", { result: "error" });
    }
    return { kind: "ok", accessToken: resgate.accessToken };
  }
  try {
    await writeAudit(db, ctx, {
      action: "refresh_connection",
      entity: "connection",
      entityId: brand,
      fields: campos,
      result: "ok",
    });
  } catch {
    log.error("audit.write_failed", { result: "error" });
  }
  return resultado;
}

/**
 * Grava os tokens novos depois de a transação do refresh falhar (ligação perdida, UPDATE ou commit
 * falhados). Corre numa ligação nova, já sem a da transação, por isso nunca espera por uma ligação
 * enquanto segura outra. Usa o mesmo advisory lock do refresh: um refresh concorrente que leu o
 * token antigo acaba antes (e o seu `needs_relogin` é corrigido aqui) ou começa depois e já lê os
 * tokens novos. Só grava se o refresh token guardado ainda for o que foi usado: uma ligação refeita
 * entretanto pelo operador não é pisada. Repõe `connected`, porque estes tokens são os válidos.
 * Nunca lança.
 */
async function resgatarTokens(
  db: Db,
  r: { valores: unknown[]; anterior: Buffer },
): Promise<boolean> {
  try {
    const u = await db.transaction(async (tx) => {
      await tx.query("select pg_advisory_xact_lock($1, hashtext($2))", [LOCK_NS, r.valores[0]]);
      return tx.query(
        `update sistema.connection
          set access_token_enc = $2, refresh_token_enc = $3, expires_at = $4,
              scopes = coalesce($5::text[], scopes), updated_at = $6, status = 'connected'
        where brand = $1 and refresh_token_enc = $7 and status in ('connected', 'needs_relogin')`,
        [...r.valores, r.anterior],
      );
    });
    return (u.rowCount ?? 0) > 0;
  } catch {
    log.error("connection.rescue_failed", { result: "error" });
    return false;
  }
}

async function marcarPrecisaDeLogin(tx: Queryable, brand: Brand, quando: Date): Promise<void> {
  await tx.query(
    `update sistema.connection set status = 'needs_relogin', updated_at = $2 where brand = $1`,
    [brand, quando],
  );
}
