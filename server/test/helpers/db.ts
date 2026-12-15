import { randomBytes } from "node:crypto";
import pg from "pg";
import { inject } from "vitest";
import { TEMPLATE_DB, TEST_APP_PASSWORD, withCredentials, withDatabase } from "./urls.js";

export interface TestDatabase {
  /** Ligação como dono do esquema (superutilizador do contentor de testes). */
  ownerUrl: string;
  /** Ligação como hh_app, com a palavra-passe de teste. */
  appUrl: string;
  /** Apaga a base de dados. */
  drop: () => Promise<void>;
}

/** Liga com repetições: o port-forward do Docker pode repor ligações em rajadas. */
export async function connectWithRetry(url: string, tentativas = 5): Promise<pg.Client> {
  for (let i = 1; ; i++) {
    const client = new pg.Client({ connectionString: url });
    try {
      await client.connect();
      return client;
    } catch (e) {
      await client.end().catch(() => undefined);
      const code = (e as NodeJS.ErrnoException).code;
      if (i >= tentativas || (code !== "ECONNRESET" && code !== "ECONNREFUSED")) throw e;
      await new Promise((r) => setTimeout(r, 200 * i));
    }
  }
}

async function withAdmin<T>(fn: (c: pg.Client) => Promise<T>): Promise<T> {
  const admin = await connectWithRetry(inject("adminUrl"));
  try {
    return await fn(admin);
  } finally {
    await admin.end();
  }
}

function novoNome(): string {
  return `hh_test_${randomBytes(6).toString("hex")}`;
}

function descrever(name: string): TestDatabase {
  const adminUrl = inject("adminUrl");
  const ownerUrl = withDatabase(adminUrl, name);
  return {
    ownerUrl,
    appUrl: withCredentials(ownerUrl, "hh_app", TEST_APP_PASSWORD),
    drop: () =>
      withAdmin(async (c) => {
        await c.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
      }),
  };
}

/** Cria uma base de dados migrada (clone do modelo) própria do ficheiro de teste. */
export async function createMigratedDatabase(): Promise<TestDatabase> {
  const name = novoNome();
  await withAdmin(async (c) => {
    await c.query(`CREATE DATABASE ${name} TEMPLATE ${TEMPLATE_DB}`);
  });
  return descrever(name);
}

/** Cria uma base de dados vazia, para testar o próprio runner de migrações. */
export async function createEmptyDatabase(): Promise<TestDatabase> {
  const name = novoNome();
  await withAdmin(async (c) => {
    await c.query(`CREATE DATABASE ${name}`);
  });
  return descrever(name);
}

/** Liga, corre a função e fecha a ligação. */
export async function withClient<T>(url: string, fn: (c: pg.Client) => Promise<T>): Promise<T> {
  const client = await connectWithRetry(url);
  try {
    return await fn(client);
  } finally {
    await client.end();
  }
}
