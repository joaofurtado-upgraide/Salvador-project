import { randomBytes } from "node:crypto";
import type pg from "pg";
import { loadConfig, type Config } from "../../src/config.js";
import type { Db } from "../../src/db/db.js";
import { saveConnection } from "../../src/domain/connections.js";
import { generate, type GeneratedData } from "../../src/seed/generate.js";
import { createMigratedDatabase, type TestDatabase } from "../helpers/db.js";
import { openAppDb } from "../helpers/domain.js";
import {
  startFakeOuraApi,
  type FakeOuraApi,
  type FakeOuraOptions,
} from "../helpers/fake-oura-api.js";
import { startFakeWhoopApi, type FakeWhoopApi } from "../helpers/fake-whoop-api.js";

export const ANCORA = "2026-12-14";
/** Lisboa = UTC no inverno: 12:00 é depois de ele acordar. */
export const AGORA = new Date("2026-12-14T12:00:00.000Z");
export const chave = randomBytes(32);

let cache: GeneratedData | undefined;
export function dados(): GeneratedData {
  cache ??= generate({ seed: "sync-whoop", anchorDate: ANCORA, days: 90 });
  return cache;
}

export interface Ambiente {
  tdb: TestDatabase;
  db: Db;
  pool: pg.Pool;
  api: FakeWhoopApi;
  /** Só com `oura: true`. */
  oura: FakeOuraApi;
  config: Config;
  fechar: () => Promise<void>;
}

/**
 * Base nova, API falsa da Whoop a servir o gerador e (opcionalmente) a ligação já feita. Com
 * `oura: true` há também uma API falsa da Oura (e a sua ligação, salvo `ligarOura: false`).
 */
export async function criarAmbiente(
  opts: {
    ligar?: boolean;
    config?: Record<string, string>;
    oura?: boolean;
    ligarOura?: boolean;
    ouraOptions?: FakeOuraOptions;
  } = {},
): Promise<Ambiente> {
  const tdb = await createMigratedDatabase();
  const { db, pool } = openAppDb(tdb.appUrl);
  const api = await startFakeWhoopApi(dados().whoop);
  const oura = opts.oura ? await startFakeOuraApi(dados().oura, opts.ouraOptions) : undefined;
  const config = loadConfig({
    NODE_ENV: "test",
    TOKEN_ENCRYPTION_KEY: chave.toString("base64"),
    WHOOP_CLIENT_ID: "id-whoop",
    WHOOP_CLIENT_SECRET: "segredo-whoop",
    WHOOP_API_URL: api.baseUrl,
    // O token nunca expira nestes testes: o endpoint de tokens não é chamado.
    WHOOP_TOKEN_URL: "http://127.0.0.1:1/token",
    ...(oura
      ? {
          OURA_CLIENT_ID: "id-oura",
          OURA_CLIENT_SECRET: "segredo-oura",
          OURA_API_URL: oura.baseUrl,
          OURA_TOKEN_URL: "http://127.0.0.1:1/token",
        }
      : {}),
    ...opts.config,
  });
  if (opts.ligar !== false) {
    await saveConnection(
      db,
      { channel: "operator", now: AGORA },
      chave,
      "whoop",
      {
        accessToken: "acesso-falso",
        refreshToken: "refresh-falso",
        expiresAt: new Date(AGORA.getTime() + 24 * 3_600_000),
        scopes: ["offline"],
      },
      [],
    );
  }
  if (oura && opts.ligarOura !== false) {
    await saveConnection(
      db,
      { channel: "operator", now: AGORA },
      chave,
      "oura",
      {
        accessToken: "acesso-oura-falso",
        refreshToken: "refresh-oura-falso",
        expiresAt: new Date(AGORA.getTime() + 24 * 3_600_000),
        scopes: ["daily"],
      },
      [],
    );
  }
  return {
    tdb,
    db,
    pool,
    api,
    oura: oura as FakeOuraApi,
    config,
    fechar: async () => {
      await api.close();
      await oura?.close();
      await pool.end();
      await tdb.drop();
    },
  };
}

/** Espera sem esperar: os testes nunca dormem de verdade. */
export const semEsperas = { now: () => Date.now(), sleep: async () => undefined };
