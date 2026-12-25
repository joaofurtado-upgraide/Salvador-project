import { PostgreSqlContainer, type StartedPostgreSqlContainer } from "@testcontainers/postgresql";
import pg from "pg";
import { migrate, setAppRolePassword } from "../src/db/migrate.js";
import { TEST_APP_PASSWORD, TEMPLATE_DB, withDatabase } from "./helpers/urls.js";

declare module "vitest" {
  export interface ProvidedContext {
    /** Ligação de administração (superutilizador) ao servidor de testes. */
    adminUrl: string;
  }
}

interface GlobalSetupProject {
  provide: (key: "adminUrl", value: string) => void;
}

/**
 * Arranca um Postgres (Testcontainers, ou TEST_DATABASE_URL se definida), prepara uma
 * base "modelo" já migrada e com o papel hh_app configurado. Cada ficheiro de teste
 * clona esta base, por isso são independentes e podem correr em paralelo.
 */
export default async function setup(project: GlobalSetupProject): Promise<() => Promise<void>> {
  process.env["LOG_LEVEL"] ??= "warn"; // sem ruído das migrações na saída dos testes
  let container: StartedPostgreSqlContainer | undefined;
  let adminUrl = process.env["TEST_DATABASE_URL"];
  if (!adminUrl) {
    container = await new PostgreSqlContainer("pgvector/pgvector:pg17")
      // Base descartável: sem fsync/WAL pesado, para os CREATE DATABASE em paralelo
      // não bloquearem o servidor (era isso que fazia as ligações expirarem/serem
      // repostas, ECONNRESET, nas execuções completas).
      .withCommand([
        "postgres",
        "-c",
        "max_connections=300",
        "-c",
        "fsync=off",
        "-c",
        "synchronous_commit=off",
        "-c",
        "full_page_writes=off",
        "-c",
        "checkpoint_timeout=1h",
        "-c",
        "max_wal_size=4GB",
      ])
      .start();
    adminUrl = container.getConnectionUri();
  }

  const admin = new pg.Client({ connectionString: adminUrl });
  await admin.connect();
  try {
    await admin.query(`DROP DATABASE IF EXISTS ${TEMPLATE_DB} WITH (FORCE)`);
    await admin.query(`CREATE DATABASE ${TEMPLATE_DB}`);
  } finally {
    await admin.end();
  }

  const templateUrl = withDatabase(adminUrl, TEMPLATE_DB);
  await migrate(templateUrl);
  await setAppRolePassword(templateUrl, TEST_APP_PASSWORD);

  project.provide("adminUrl", adminUrl);
  return async () => {
    if (container) await container.stop();
  };
}
