import { spawnSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import type pg from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { loadConfig, type Config } from "../../src/config.js";
import type { Db } from "../../src/db/db.js";
import { OperatorError } from "../../src/domain/errors.js";
import { runOAuthConnect } from "../../src/oauth/connect.js";
import { decryptSecret } from "../../src/oauth/crypto.js";
import { createMigratedDatabase, type TestDatabase } from "../helpers/db.js";
import { openAppDb } from "../helpers/domain.js";
import { startFakeBrand, type FakeBrandServer } from "../helpers/fake-brand.js";

let tdb: TestDatabase;
let db: Db;
let pool: pg.Pool;
let fake: FakeBrandServer;
const chave = randomBytes(32);

beforeAll(async () => {
  tdb = await createMigratedDatabase();
  ({ db, pool } = openAppDb(tdb.appUrl));
});
afterAll(async () => {
  await pool.end();
  await tdb.drop();
});
beforeEach(async () => {
  fake = await startFakeBrand();
});
afterEach(async () => {
  await fake.close();
});

function config(extra: Record<string, string> = {}): Config {
  return loadConfig({
    NODE_ENV: "test",
    TOKEN_ENCRYPTION_KEY: chave.toString("base64"),
    WHOOP_CLIENT_ID: "id-whoop",
    WHOOP_CLIENT_SECRET: "segredo-whoop",
    WHOOP_REDIRECT_URI: "https://exemplo.invalid/cb-whoop",
    WHOOP_AUTH_URL: fake.authUrl,
    WHOOP_TOKEN_URL: fake.tokenUrl,
    OURA_CLIENT_ID: "id-oura",
    OURA_CLIENT_SECRET: "segredo-oura",
    OURA_REDIRECT_URI: "https://exemplo.invalid/cb-oura",
    OURA_AUTH_URL: fake.authUrl,
    OURA_TOKEN_URL: fake.tokenUrl,
    ...extra,
  });
}

/** Corre o comando; `resposta` recebe o URL de autorização impresso e devolve o que o operador cola. */
async function correr(
  brand: "whoop" | "oura",
  resposta: (autorizacao: URL) => string,
  cfg = config(),
): Promise<{ saida: string; auth: URL }> {
  let saida = "";
  let auth!: URL;
  await runOAuthConnect(brand, {
    config: cfg,
    db,
    write: (t) => {
      saida += t;
    },
    readLine: async () => {
      auth = new URL(/https?:\/\/\S+authorize\?\S+/.exec(saida)![0]);
      return resposta(auth);
    },
    now: () => new Date("2026-12-16T10:00:00.000Z"),
  });
  return { saida, auth };
}

const retorno = (auth: URL, base: string, extra = "") =>
  `${base}?code=codigo-123&state=${auth.searchParams.get("state")}${extra}`;

describe("oauth:connect whoop", () => {
  it("imprime o URL com os scopes e um state de 8+ caracteres, troca o código e grava encriptado", async () => {
    const { saida, auth } = await correr("whoop", (a) =>
      retorno(a, "https://exemplo.invalid/cb-whoop"),
    );
    expect(auth.searchParams.get("client_id")).toBe("id-whoop");
    expect(auth.searchParams.get("redirect_uri")).toBe("https://exemplo.invalid/cb-whoop");
    expect(auth.searchParams.get("response_type")).toBe("code");
    expect(auth.searchParams.get("scope")).toBe(
      "read:recovery read:cycles read:sleep read:workout read:body_measurement read:profile offline",
    );
    expect(auth.searchParams.get("state")!.length).toBeGreaterThanOrEqual(8);
    expect(auth.searchParams.get("code_challenge")).toBeNull();
    const p = fake.requests[0]!.params;
    expect(p.get("grant_type")).toBe("authorization_code");
    expect(p.get("code")).toBe("codigo-123");
    expect(p.get("redirect_uri")).toBe("https://exemplo.invalid/cb-whoop");
    expect(p.get("client_secret")).toBe("segredo-whoop");
    const r = await db.query<{ status: string; access_token_enc: Buffer; scopes: string[] }>(
      "select status, access_token_enc, scopes from sistema.connection where brand = 'whoop'",
    );
    expect(r.rows[0]!.status).toBe("connected");
    expect(decryptSecret(chave, r.rows[0]!.access_token_enc)).toBe("acesso-1");
    expect(saida).toContain("Ligação à Whoop guardada.");
    expect(saida).not.toContain("acesso-1");
    expect(saida).not.toContain("refresh-1");
  });

  it("religar (needs_relogin) substitui os tokens e volta a connected", async () => {
    await db.query("update sistema.connection set status = 'needs_relogin' where brand = 'whoop'");
    await correr("whoop", (a) => retorno(a, "https://exemplo.invalid/cb-whoop"));
    const r = await db.query<{ status: string }>(
      "select status from sistema.connection where brand = 'whoop'",
    );
    expect(r.rows[0]!.status).toBe("connected");
  });

  it("recusa um state diferente sem chamar a marca", async () => {
    const antes = fake.requests.length;
    await expect(
      correr("whoop", () => "https://exemplo.invalid/cb-whoop?code=x&state=outro-state-qualquer"),
    ).rejects.toThrow(/state/);
    expect(fake.requests.length).toBe(antes);
  });

  it("recusa texto que não é URL, URL sem código e erro da marca", async () => {
    await expect(correr("whoop", () => "isto não é um url")).rejects.toThrow(/URL completo/);
    await expect(
      correr("whoop", (a) => `https://exemplo.invalid/cb?state=${a.searchParams.get("state")}`),
    ).rejects.toThrow(/código/);
    await expect(
      correr(
        "whoop",
        (a) =>
          `https://exemplo.invalid/cb?error=access_denied&state=${a.searchParams.get("state")}`,
      ),
    ).rejects.toThrow(/não autorizou/);
  });

  it("falha do endpoint de tokens: mensagem em português, sem detalhes nem tokens", async () => {
    fake.respond(() => ({ status: 400, body: { error: "invalid_grant", access_token: "vazado" } }));
    const erro = await correr("whoop", (a) => retorno(a, "https://exemplo.invalid/cb-whoop")).catch(
      (e: unknown) => e,
    );
    expect(erro).toBeInstanceOf(OperatorError);
    expect((erro as Error).message).toMatch(/recusou o código/);
    expect((erro as Error).message).not.toContain("vazado");
  });

  it("sem refresh token (falta o scope offline) não grava", async () => {
    await db.query("update sistema.connection set status = 'disconnected'");
    fake.respond(() => ({ status: 200, body: { access_token: "a", expires_in: 3600 } }));
    await expect(
      correr("whoop", (a) => retorno(a, "https://exemplo.invalid/cb-whoop")),
    ).rejects.toThrow(/offline/);
    const r = await db.query<{ status: string }>(
      "select status from sistema.connection where brand = 'whoop'",
    );
    expect(r.rows[0]!.status).toBe("disconnected");
  });
});

describe("oauth:connect oura", () => {
  it("usa PKCE (S256) e envia o code_verifier correspondente", async () => {
    const { auth } = await correr("oura", (a) => retorno(a, "https://exemplo.invalid/cb-oura"));
    expect(auth.searchParams.get("scope")).toBe("daily spo2 heart_health workout personal");
    expect(auth.searchParams.get("code_challenge_method")).toBe("S256");
    const verifier = fake.requests.at(-1)!.params.get("code_verifier")!;
    expect(verifier.length).toBeGreaterThanOrEqual(43);
    expect(createHash("sha256").update(verifier).digest("base64url")).toBe(
      auth.searchParams.get("code_challenge"),
    );
    const r = await db.query<{ status: string }>(
      "select status from sistema.connection where brand = 'oura'",
    );
    expect(r.rows[0]!.status).toBe("connected");
  });

  it("recusa com OURA_ENABLED=false: mensagem de operador, sem pedir nada nem tocar na base", async () => {
    const contar = async () =>
      (
        await db.query<{ c: number; a: number }>(
          "select (select count(*) from sistema.connection where brand = 'oura')::int as c, (select count(*) from sistema.audit_log)::int as a",
        )
      ).rows[0];
    const antes = await contar();
    let lido = false;
    const p = correr(
      "oura",
      () => {
        lido = true;
        return "x";
      },
      config({ OURA_ENABLED: "false" }),
    );
    await expect(p).rejects.toThrow("A Oura está desligada (OURA_ENABLED=false).");
    await expect(p).rejects.toBeInstanceOf(OperatorError);
    expect(lido).toBe(false);
    expect(await contar()).toEqual(antes);
    expect(fake.requests).toHaveLength(0);
  });

  it("na linha de comandos: mensagem em PT-PT no stderr e código de saída 1", () => {
    const r = spawnSync(process.execPath, ["--import", "tsx", "src/oauth/connect.ts", "oura"], {
      cwd: new URL("../..", import.meta.url),
      encoding: "utf8",
      env: {
        ...process.env,
        NODE_ENV: "test",
        OURA_ENABLED: "false",
        // Nunca chega a ligar: a recusa vem antes de qualquer acesso à base.
        DATABASE_URL: "postgres://x:y@127.0.0.1:1/z",
      },
    });
    expect(r.stderr.trim()).toBe("A Oura está desligada (OURA_ENABLED=false).");
    expect(r.status).toBe(1);
  });
});

describe("configuração em falta", () => {
  it("sem credenciais da marca ou sem redirect URI, diz que variáveis faltam", async () => {
    await expect(correr("whoop", () => "x", loadConfig({ NODE_ENV: "test" }))).rejects.toThrow(
      /WHOOP_CLIENT_ID/,
    );
    const semRedirect = config();
    await expect(
      correr("whoop", () => "x", { ...semRedirect, WHOOP_REDIRECT_URI: undefined }),
    ).rejects.toThrow(/WHOOP_REDIRECT_URI/);
  });
});
