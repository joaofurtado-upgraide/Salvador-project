// `pnpm dataset:build`: arranca um Postgres descartável (Testcontainers, precisa de Docker),
// carrega o seed com a âncora fixa e escreve artifact/data/dataset.json.

import { writeFile } from "node:fs/promises";
import { PostgreSqlContainer } from "@testcontainers/postgresql";
import { createDb } from "../db/db.js";
import { migrate, setAppRolePassword } from "../db/migrate.js";
import { createPool } from "../db/pool.js";
import { buildDataset, DATASET_PATH, serializeDataset } from "./dataset.js";

process.env["LOG_LEVEL"] ??= "warn";
const APP_PASSWORD = "dataset-build";

function comCredenciais(url: string, user: string, password: string): string {
  const u = new URL(url);
  u.username = user;
  u.password = password;
  return u.toString();
}

async function main(): Promise<void> {
  const container = await new PostgreSqlContainer("pgvector/pgvector:pg17").start();
  try {
    const owner = container.getConnectionUri();
    await migrate(owner);
    await setAppRolePassword(owner, APP_PASSWORD);
    const pool = createPool(comCredenciais(owner, "hh_app", APP_PASSWORD), 4);
    try {
      const dataset = await buildDataset(createDb(pool));
      await writeFile(DATASET_PATH, serializeDataset(dataset), "utf8");
      process.stdout.write(
        `Dataset escrito em ${DATASET_PATH} (${Object.keys(dataset.responses).length} respostas).\n`,
      );
    } finally {
      await pool.end();
    }
  } finally {
    await container.stop();
  }
}

main().catch((erro: unknown) => {
  process.stderr.write(
    `Falha ao gerar o dataset (${erro instanceof Error ? erro.name : "erro"}).\n`,
  );
  process.exitCode = 1;
});
