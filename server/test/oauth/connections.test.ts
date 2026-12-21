import { randomBytes } from "node:crypto";
import type pg from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { loadConfig, type Config } from "../../src/config.js";
import type { Db, Queryable } from "../../src/db/db.js";
import { saveConnection } from "../../src/domain/connections.js";
import { OperatorError } from "../../src/domain/errors.js";
import { getAccessToken } from "../../src/oauth/connections.js";
import { decryptSecret, encryptSecret } from "../../src/oauth/crypto.js";
import { createMigratedDatabase, type TestDatabase } from "../helpers/db.js";
import { openAppDb, ctx } from "../helpers/domain.js";
import { startFakeBrand, type FakeBrandServer } from "../helpers/fake-brand.js";

let tdb: TestDatabase;
let db: Db;
let pool: pg.Pool;
let fake: FakeBrandServer;
const chave = randomBytes(32);
const AGORA = new Date("2026-12-16T10:00:00.000Z");
const relogio = () => AGORA;

function configurar(extra: Record<string, string> = {}): Config {
  return loadConfig({
    NODE_ENV: "test",
    TOKEN_ENCRYPTION_KEY: chave.toString("base64"),
    WHOOP_CLIENT_ID: "id-whoop",
    WHOOP_CLIENT_SECRET: "segredo-whoop",
    WHOOP_TOKEN_URL: fake.tokenUrl,
    OURA_CLIENT_ID: "id-oura",
    OURA_CLIENT_SECRET: "segredo-oura",
    OURA_TOKEN_URL: fake.tokenUrl,
    ...extra,
  });
}

async function ligar(expiraEmMs: number, brand: "whoop" | "oura" = "whoop") {
  await saveConnection(
    db,
    { ...ctx, channel: "operator" },
    chave,
    brand,
    {
      accessToken: "acesso-inicial",
      refreshToken: "refresh-inicial",
      expiresAt: new Date(AGORA.getTime() + expiraEmMs),
      scopes: ["a", "b"],
    },
    [],
  );
}

async function linha(brand = "whoop") {
  const r = await db.query<{
    status: string;
    access_token_enc: Buffer;
    refresh_token_enc: Buffer;
    expires_at: Date;
    scopes: string[];
  }>("select * from sistema.connection where brand = $1", [brand]);
  return r.rows[0]!;
}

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
  await db.query("update sistema.connection set status = 'disconnected'");
});

describe("saveConnection", () => {
  it("grava os tokens encriptados e religar substitui-os", async () => {
    await ligar(3600_000);
    const l = await linha();
    expect(l.status).toBe("connected");
    expect(l.access_token_enc.toString("latin1")).not.toContain("acesso-inicial");
    expect(decryptSecret(chave, l.refresh_token_enc)).toBe("refresh-inicial");
    await db.query("update sistema.connection set status = 'needs_relogin' where brand = 'whoop'");
    await ligar(7200_000);
    expect((await linha()).status).toBe("connected");
    const auditoria = await db.query(
      "select fields from sistema.audit_log where action = 'connect_brand' and channel = 'operator'",
    );
    expect(auditoria.rows.length).toBeGreaterThanOrEqual(2);
    expect(JSON.stringify(auditoria.rows)).not.toContain("refresh-inicial");
  });

  it("o hh_app não consegue apagar ligações", async () => {
    await ligar(3600_000);
    await expect(db.query("delete from sistema.connection")).rejects.toMatchObject({
      code: "42501",
    });
  });
});

describe("getAccessToken", () => {
  it("devolve o token atual sem refresh quando faltam mais de 5 minutos", async () => {
    await ligar(10 * 60_000);
    const t = await getAccessToken("whoop", { db, config: configurar(), now: relogio });
    expect(t).toBe("acesso-inicial");
    expect(fake.requests).toHaveLength(0);
  });

  it("faz refresh quando faltam menos de 5 minutos e grava o refresh novo", async () => {
    await ligar(4 * 60_000);
    const t = await getAccessToken("whoop", { db, config: configurar(), now: relogio });
    expect(t).toBe("acesso-1");
    expect(fake.requests).toHaveLength(1);
    const p = fake.requests[0]!.params;
    expect(p.get("grant_type")).toBe("refresh_token");
    expect(p.get("refresh_token")).toBe("refresh-inicial");
    expect(p.get("client_id")).toBe("id-whoop");
    const l = await linha();
    expect(decryptSecret(chave, l.refresh_token_enc)).toBe("refresh-1");
    expect(decryptSecret(chave, l.access_token_enc)).toBe("acesso-1");
    expect(l.expires_at.getTime()).toBe(AGORA.getTime() + 3600_000);
    // Segunda chamada: já está válido, sem novo pedido.
    expect(await getAccessToken("whoop", { db, config: configurar(), now: relogio })).toBe(
      "acesso-1",
    );
    expect(fake.requests).toHaveLength(1);
  });

  it("nunca faz dois refresh em paralelo para a mesma ligação", async () => {
    await ligar(60_000);
    fake.respond((_r, n) => ({
      status: 200,
      body: { access_token: `acesso-${n}`, refresh_token: `refresh-${n}`, expires_in: 3600 },
    }));
    const cfg = configurar();
    const todos = await Promise.all(
      Array.from({ length: 6 }, () => getAccessToken("whoop", { db, config: cfg, now: relogio })),
    );
    expect(fake.requests).toHaveLength(1);
    expect(new Set(todos)).toEqual(new Set(["acesso-1"]));
  });

  it("invalid_grant passa a ligação a needs_relogin e deixa isso gravado", async () => {
    await ligar(60_000);
    fake.respond(() => ({ status: 400, body: { error: "invalid_grant" } }));
    await expect(
      getAccessToken("whoop", { db, config: configurar(), now: relogio }),
    ).rejects.toMatchObject({ code: "INVALID_STATE" });
    expect((await linha()).status).toBe("needs_relogin");
    // Já não tenta mais refresh enquanto não for religada.
    await expect(
      getAccessToken("whoop", { db, config: configurar(), now: relogio }),
    ).rejects.toMatchObject({ code: "INVALID_STATE" });
    expect(fake.requests).toHaveLength(1);
  });

  // Correção C4 (docs/specs/revisao-codigo-correcoes.md). Nível: integração. A Whoop invalida o
  // refresh token antigo a cada refresh: uma falha da auditoria não pode desfazer os tokens novos,
  // senão a ligação exigia novo login (com o utilizador final).
  it("uma falha da auditoria não perde os tokens novos do refresh", async () => {
    await ligar(4 * 60_000);
    const semAuditoria = (q: Queryable): Queryable =>
      ({
        query: (t: string, p?: unknown[]) =>
          /insert into sistema\.audit_log/.test(t)
            ? Promise.reject(new Error("auditoria em baixo"))
            : q.query(t, p),
      }) as Queryable;
    const avariada: Db = {
      ...semAuditoria(db),
      transaction: (fn) => db.transaction((tx) => fn(semAuditoria(tx))),
    } as Db;
    expect(
      await getAccessToken("whoop", { db: avariada, config: configurar(), now: relogio }),
    ).toBe("acesso-1");
    const l = await linha();
    expect(l.status).toBe("connected");
    expect(decryptSecret(chave, l.refresh_token_enc)).toBe("refresh-1");
    // A chamada seguinte usa o token novo, sem novo refresh.
    expect(await getAccessToken("whoop", { db, config: configurar(), now: relogio })).toBe(
      "acesso-1",
    );
    expect(fake.requests).toHaveLength(1);
  });

  // Extensão da C4 (resgate). Nível: integração. A ligação da transação cai entre a resposta do
  // refresh e o commit: os tokens novos gravam-se numa ligação nova, depois de libertar a primeira.
  describe("resgate dos tokens quando a transação do refresh falha", () => {
    const UPDATE_TOKENS = /update sistema\.connection\s+set access_token_enc/;
    // Falha só o primeiro UPDATE dos tokens (a ligação cai uma vez); o resgate já passa.
    const comFalhaNoUpdate = (antes?: () => Promise<void>): Db => {
      let falhou = false;
      return {
        query: (t: string, p?: unknown[]) => db.query(t, p),
        transaction: (fn) =>
          db.transaction((tx) =>
            fn({
              query: async (t: string, p?: unknown[]) => {
                if (UPDATE_TOKENS.test(t) && !falhou) {
                  falhou = true;
                  await antes?.();
                  throw new Error("ligação perdida");
                }
                return tx.query(t, p);
              },
            } as Queryable),
          ),
      } as Db;
    };

    it("grava os tokens novos numa ligação nova e devolve o token", async () => {
      await ligar(4 * 60_000);
      const db2 = comFalhaNoUpdate();
      expect(await getAccessToken("whoop", { db: db2, config: configurar(), now: relogio })).toBe(
        "acesso-1",
      );
      const l = await linha();
      expect(l.status).toBe("connected");
      expect(decryptSecret(chave, l.refresh_token_enc)).toBe("refresh-1");
      expect(await getAccessToken("whoop", { db, config: configurar(), now: relogio })).toBe(
        "acesso-1",
      );
      expect(fake.requests).toHaveLength(1);
      const a = await db.query<{ result: string; fields: string[] }>(
        "select result, fields from sistema.audit_log where action = 'refresh_connection' order by id desc limit 1",
      );
      expect(a.rows[0]).toEqual({
        result: "ok",
        fields: ["access_token", "refresh_token", "expires_at", "status"],
      });
    });

    it.each([
      { estado: "needs_relogin", resgatado: true },
      { estado: "disconnected", resgatado: false },
    ])("ligação em $estado entretanto: resgatada=$resgatado", async ({ estado, resgatado }) => {
      await ligar(4 * 60_000);
      const db2 = comFalhaNoUpdate(async () => {
        await db.query("update sistema.connection set status = $2 where brand = $1", [
          "whoop",
          estado,
        ]);
      });
      const chamada = getAccessToken("whoop", { db: db2, config: configurar(), now: relogio });
      if (resgatado) {
        expect(await chamada).toBe("acesso-1");
        const l = await linha();
        expect(l.status).toBe("connected");
        expect(decryptSecret(chave, l.refresh_token_enc)).toBe("refresh-1");
      } else {
        await expect(chamada).rejects.toThrow("ligação perdida");
        const l = await linha();
        expect(l.status).toBe(estado);
        expect(decryptSecret(chave, l.refresh_token_enc)).toBe("refresh-inicial");
      }
    });

    // Corrida: outro refresh, à espera do lock, lê o token antigo e recebe invalid_grant. Em
    // qualquer ordem, a ligação acaba com os tokens resgatados e connected (o resgate usa o lock).
    it("um refresh concorrente com o token antigo não deixa a ligação em needs_relogin", async () => {
      await ligar(4 * 60_000);
      fake.respond((_r, n) =>
        n === 1
          ? {
              status: 200,
              body: { access_token: "acesso-1", refresh_token: "refresh-1", expires_in: 3600 },
            }
          : { status: 400, body: { error: "invalid_grant" } },
      );
      let outro: Promise<unknown> | undefined;
      const db2 = comFalhaNoUpdate(async () => {
        outro = getAccessToken("whoop", { db, config: configurar(), now: relogio }).catch(
          (e: unknown) => e,
        );
        // Só falha depois de o outro estar mesmo à espera do advisory lock.
        for (let i = 0; i < 200; i++) {
          const w = await db.query(
            `select 1 from pg_locks
              where locktype = 'advisory' and not granted
                and database = (select oid from pg_database where datname = current_database())`,
          );
          if (w.rowCount) return;
          await new Promise((r) => setTimeout(r, 10));
        }
        throw new Error("o outro refresh não chegou ao lock");
      });
      expect(await getAccessToken("whoop", { db: db2, config: configurar(), now: relogio })).toBe(
        "acesso-1",
      );
      expect(await outro).toMatchObject({ code: "INVALID_STATE" });
      // O outro refresh chegou mesmo à marca com o token antigo (a corrida foi exercitada).
      expect(fake.requests).toHaveLength(2);
      const l = await linha();
      expect(l.status).toBe("connected");
      expect(decryptSecret(chave, l.refresh_token_enc)).toBe("refresh-1");
    });

    it("não pisa uma ligação que mudou entretanto (religada pelo operador)", async () => {
      await ligar(4 * 60_000);
      const db2 = comFalhaNoUpdate(async () => {
        await db.query(
          "update sistema.connection set refresh_token_enc = $2, access_token_enc = $3 where brand = $1",
          [
            "whoop",
            encryptSecret(chave, "refresh-religado"),
            encryptSecret(chave, "acesso-religado"),
          ],
        );
      });
      await expect(
        getAccessToken("whoop", { db: db2, config: configurar(), now: relogio }),
      ).rejects.toThrow("ligação perdida");
      expect(decryptSecret(chave, (await linha()).refresh_token_enc)).toBe("refresh-religado");
    });
  });

  it("o refresh continua auditado (sem valores)", async () => {
    await ligar(4 * 60_000);
    await getAccessToken("whoop", { db, config: configurar(), now: relogio });
    const a = await db.query<{ result: string; fields: string[] }>(
      "select result, fields from sistema.audit_log where action = 'refresh_connection' order by id desc limit 1",
    );
    expect(a.rows[0]).toEqual({
      result: "ok",
      fields: ["access_token", "refresh_token", "expires_at"],
    });
  });

  it("um erro transitório não perde o refresh token nem muda o estado", async () => {
    await ligar(60_000);
    fake.respond(() => ({ status: 503, body: {} }));
    await expect(
      getAccessToken("whoop", { db, config: configurar(), now: relogio }),
    ).rejects.toMatchObject({ code: "unavailable" });
    const l = await linha();
    expect(l.status).toBe("connected");
    expect(decryptSecret(chave, l.refresh_token_enc)).toBe("refresh-inicial");
  });

  it("com a chave errada a ligação passa a needs_relogin", async () => {
    await ligar(3600_000);
    const outra = configurar({ TOKEN_ENCRYPTION_KEY: randomBytes(32).toString("base64") });
    await expect(
      getAccessToken("whoop", { db, config: outra, now: relogio }),
    ).rejects.toMatchObject({ code: "INVALID_STATE" });
    expect((await linha()).status).toBe("needs_relogin");
  });

  it("sem ligação ou em needs_relogin não grava auditoria 'rejected' a cada chamada", async () => {
    const antes = await db.query<{ n: number }>(
      "select count(*)::int as n from sistema.audit_log where result = 'rejected'",
    );
    for (let i = 0; i < 3; i++) {
      await expect(
        getAccessToken("oura", { db, config: configurar(), now: relogio }),
      ).rejects.toMatchObject({ code: "INVALID_STATE" });
    }
    await ligar(60_000);
    await db.query("update sistema.connection set status = 'needs_relogin' where brand = 'whoop'");
    for (let i = 0; i < 3; i++) {
      await expect(
        getAccessToken("whoop", { db, config: configurar(), now: relogio }),
      ).rejects.toMatchObject({ code: "INVALID_STATE" });
    }
    const depois = await db.query<{ n: number }>(
      "select count(*)::int as n from sistema.audit_log where result = 'rejected'",
    );
    expect(depois.rows[0]!.n).toBe(antes.rows[0]!.n);
    expect(fake.requests).toHaveLength(0);
  });

  it("sem credenciais da marca lança OperatorError (o chamador verifica brandConfigured antes)", async () => {
    const semCredenciais = loadConfig({ NODE_ENV: "test" });
    await expect(
      getAccessToken("whoop", { db, config: semCredenciais, now: relogio }),
    ).rejects.toBeInstanceOf(OperatorError);
  });

  it("sem ligação (ou desligada) pede para ligar; com a Oura desligada recusa", async () => {
    await expect(
      getAccessToken("oura", { db, config: configurar(), now: relogio }),
    ).rejects.toMatchObject({ code: "INVALID_STATE" });
    await ligar(3600_000, "oura");
    expect(await getAccessToken("oura", { db, config: configurar(), now: relogio })).toBe(
      "acesso-inicial",
    );
    await expect(
      getAccessToken("oura", { db, config: configurar({ OURA_ENABLED: "false" }), now: relogio }),
    ).rejects.toMatchObject({ code: "INVALID_STATE" });
  });
});
