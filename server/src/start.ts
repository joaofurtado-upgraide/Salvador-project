// Ponto de entrada único da imagem (CMD): a variável HH_SERVICE escolhe o que corre.
//   api:  migra, aplica o papel hh_app, (só no staging) carrega o seed e arranca a API no mesmo processo.
//   jobs: corre uma vez a lógica de jobs.ts e termina (o cron do Railway volta a chamá-lo).
// Sem HH_SERVICE, ou com um valor desconhecido, sai com código 1: nunca arranca a api por omissão.
// A sequência é lógica pura (runStart, com passos injetáveis); os passos reais ficam em realSteps.
import { pathToFileURL } from "node:url";
import { OperatorError } from "./domain/errors.js";
import { errorCode, log } from "./log.js";
import { OTHER_DATASET } from "./seed/load.js";

/** Âncora do seed do staging: a data em que o seed foi carregado (o seed é idempotente por seed e versão). */
export const STAGING_SEED_ANCHOR = "2026-12-16";

export type ServiceName = "api" | "jobs";

export interface StartSteps {
  migrate: () => Promise<void>;
  appRole: () => Promise<void>;
  seed: () => Promise<void>;
  api: () => Promise<void>;
  jobs: () => Promise<void>;
}

export function parseService(valor: string | undefined): ServiceName {
  if (valor === "api" || valor === "jobs") return valor;
  throw new OperatorError(
    valor
      ? 'A variável de ambiente HH_SERVICE tem um valor desconhecido. Valores aceites: "api" ou "jobs".'
      : 'Falta a variável de ambiente HH_SERVICE. Valores aceites: "api" ou "jobs".',
  );
}

async function passo(nome: string, fn: () => Promise<void>): Promise<void> {
  try {
    await fn();
  } catch (erro) {
    log.error("start.step", { step: nome, result: "failed", error_code: errorCode(erro) });
    throw erro;
  }
  log.info("start.step", { step: nome, result: "ok" });
}

/**
 * O seed do staging corre em cada arranque. Se a base já tem outro conjunto do gerador (seed ou versão
 * mudados), é só um aviso e a API arranca; qualquer outra falha impede o arranque.
 */
async function seedTolerante(seed: () => Promise<void>): Promise<void> {
  try {
    await seed();
  } catch (erro) {
    if (erro instanceof OperatorError && erro.code === OTHER_DATASET) {
      log.warn("start.step", { step: "seed", result: "skipped", error_code: erro.code });
      return;
    }
    log.error("start.step", { step: "seed", result: "failed", error_code: errorCode(erro) });
    throw erro;
  }
  log.info("start.step", { step: "seed", result: "ok" });
}

export interface StartOptions {
  service: string | undefined;
  nodeEnv: string | undefined;
  steps: StartSteps;
}

export async function runStart(o: StartOptions): Promise<void> {
  const service = parseService(o.service);
  if (service === "jobs") {
    await o.steps.jobs();
    return;
  }
  await passo("migrate", o.steps.migrate);
  await passo("app_role", o.steps.appRole);
  if (o.nodeEnv === "staging") await seedTolerante(o.steps.seed);
  // A API arranca e fica a correr (só devolve se arrancar sem erro).
  await o.steps.api();
}

function exigir(valor: string | undefined, nome: string): string {
  if (!valor) throw new OperatorError(`Falta a variável de ambiente ${nome}.`);
  return valor;
}

/** Passos reais. Importações dinâmicas: cada serviço só carrega o que usa. */
export function realSteps(): StartSteps {
  return {
    migrate: async () => {
      const { loadConfig } = await import("./config.js");
      const { migrate } = await import("./db/migrate.js");
      await migrate(exigir(loadConfig().MIGRATION_DATABASE_URL, "MIGRATION_DATABASE_URL"));
    },
    appRole: async () => {
      const { loadConfig } = await import("./config.js");
      const { setAppRolePassword } = await import("./db/migrate.js");
      const config = loadConfig();
      await setAppRolePassword(
        exigir(config.MIGRATION_DATABASE_URL, "MIGRATION_DATABASE_URL"),
        exigir(config.APP_DB_PASSWORD, "APP_DB_PASSWORD"),
      );
    },
    seed: async () => {
      const { loadConfig } = await import("./config.js");
      const { closePool, getPool } = await import("./db/pool.js");
      const { createDb } = await import("./db/db.js");
      const { DEFAULT_SEED, runStaging } = await import("./seed/cli.js");
      const config = loadConfig();
      try {
        await runStaging({
          db: createDb(getPool(config)),
          seed: DEFAULT_SEED,
          anchor: STAGING_SEED_ANCHOR,
          nodeEnv: config.NODE_ENV,
        });
      } finally {
        await closePool();
      }
    },
    // O api.ts arranca ao ser importado e trata ele próprio das falhas (sai com 1).
    api: async () => {
      await import("./api.js");
    },
    jobs: async () => {
      const { TIMEOUT_GLOBAL_MS, runJobsOnce } = await import("./jobs.js");
      const { closePool } = await import("./db/pool.js");
      // O Railway não mata execuções presas e salta as seguintes: termina sempre.
      const limite = setTimeout(() => {
        log.error("jobs.failed", { error_code: "timeout" });
        process.exit(1);
      }, TIMEOUT_GLOBAL_MS);
      limite.unref();
      try {
        await runJobsOnce(Date.now());
        await closePool();
      } catch (erro) {
        log.error("jobs.failed", { error_code: errorCode(erro) });
        await closePool().catch(() => undefined);
        process.exit(1);
      }
      process.exit(0);
    },
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  runStart({
    service: process.env["HH_SERVICE"],
    nodeEnv: process.env["NODE_ENV"],
    steps: realSteps(),
  }).catch((erro: unknown) => {
    // Só mensagens nossas (OperatorError); de resto, só o código estável.
    // Mensagens com `cause` (por exemplo de migração) podem trazer texto do Postgres: ficam fora do serviço.
    if (erro instanceof OperatorError && erro.cause === undefined) {
      log.error("start.failed", { error_code: "operator_error" });
      process.stderr.write(`${erro.message}\n`);
    } else {
      log.error("start.failed", { error_code: errorCode(erro) });
    }
    process.exit(1);
  });
}
