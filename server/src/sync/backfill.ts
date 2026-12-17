// Ferramenta de operador: puxa o histórico de uma marca no setup, em blocos de 30 dias.
//   pnpm --filter @health-hub/server sync:backfill --brand <whoop|oura> --from AAAA-MM-DD
// Só escreve contagens no ecrã (nunca dados de saúde) e nunca mostra nem regista tokens.
import { pathToFileURL } from "node:url";
import { loadConfig, type Config } from "../config.js";
import { createDb, type Db } from "../db/db.js";
import { closePool, getPool } from "../db/pool.js";
import { DomainError, OperatorError } from "../domain/errors.js";
import { lisbonDay } from "../domain/time.js";
import { BRAND_NAMES, brandConfigured } from "../oauth/brands.js";
import { errorCode, log } from "../log.js";
import { backfillOura } from "./oura-sync.js";
import { OuraApiError } from "./oura.js";
import { backfillWhoop, type WhoopSyncDeps } from "./whoop-sync.js";
import { WhoopApiError } from "./whoop.js";

export interface BackfillArgs {
  brand: "whoop" | "oura";
  from: string;
}

const USO = "Uso: sync:backfill --brand <whoop|oura> --from AAAA-MM-DD";

export function parseBackfillArgs(argv: readonly string[], now: Date = new Date()): BackfillArgs {
  const valores = new Map<string, string>();
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i] as string;
    const igual = /^--(brand|from)=(.*)$/.exec(a);
    if (igual) valores.set(igual[1] as string, igual[2] as string);
    else if (a === "--brand" || a === "--from") {
      const v = argv[i + 1];
      if (v === undefined || v.startsWith("--")) throw new OperatorError(USO);
      valores.set(a.slice(2), v);
      i++;
    } else throw new OperatorError(USO);
  }
  const brand = valores.get("brand");
  const from = valores.get("from");
  if (brand !== "whoop" && brand !== "oura") throw new OperatorError(USO);
  if (from === undefined || !/^\d{4}-\d{2}-\d{2}$/.test(from) || Number.isNaN(Date.parse(from))) {
    throw new OperatorError(`A data tem de ser AAAA-MM-DD. ${USO}`);
  }
  if (new Date(Date.parse(from)).toISOString().slice(0, 10) !== from) {
    throw new OperatorError(`A data não existe. ${USO}`);
  }
  if (from > lisbonDay(now)) throw new OperatorError("A data de início está no futuro.");
  return { brand, from };
}

export interface BackfillCliDeps {
  config: Config;
  db: Db;
  write: (texto: string) => void;
  now?: () => Date;
  fetch?: typeof fetch;
  clock?: WhoopSyncDeps["clock"];
}

/** Histórico da marca desde `args.from`. Falhas previsíveis viram OperatorError (mensagem segura). */
export async function runBackfill(args: BackfillArgs, deps: BackfillCliDeps): Promise<void> {
  const brand = args.brand;
  const nome = BRAND_NAMES[brand];
  if (brand === "oura" && !deps.config.OURA_ENABLED) {
    throw new OperatorError("A Oura está desligada (OURA_ENABLED=false).");
  }
  if (!brandConfigured(deps.config, brand)) {
    const prefixo = brand === "whoop" ? "WHOOP" : "OURA";
    throw new OperatorError(
      `Faltam as variáveis ${prefixo}_CLIENT_ID e ${prefixo}_CLIENT_SECRET (credenciais da app da ${nome}).`,
    );
  }
  const sync: WhoopSyncDeps = {
    db: deps.db,
    config: deps.config,
    channel: "operator",
    ...(deps.now ? { now: deps.now } : {}),
    ...(deps.fetch ? { fetch: deps.fetch } : {}),
    ...(deps.clock ? { clock: deps.clock } : {}),
  };
  deps.write(`A puxar o histórico da ${nome} desde ${args.from}, em blocos de 30 dias.\n`);
  try {
    const puxar = brand === "whoop" ? backfillWhoop : backfillOura;
    const total = await puxar(sync, args.from, (p) => {
      deps.write(
        `Bloco ${p.chunk}/${p.chunks}: ${p.summary.days} dias, ${p.summary.workouts} treinos.\n`,
      );
    });
    log.info("sync.backfill_done", { count: total.days });
    deps.write(
      `Concluído: ${total.days} dias e ${total.workouts} treinos gravados (${total.requests} pedidos).\n`,
    );
  } catch (e) {
    if (e instanceof DomainError) throw new OperatorError(e.message);
    if (e instanceof WhoopApiError || e instanceof OuraApiError) {
      log.warn("sync.backfill_failed", { error_code: e.code });
      throw new OperatorError(
        e.code === "unauthorized"
          ? `A ${nome} recusou o acesso. Volta a ligar com oauth:connect ${brand}.`
          : e.code === "forbidden"
            ? `A ${nome} recusou o acesso (403): confirma que a conta tem a subscrição ativa e que o acesso não foi revogado.`
            : `A ${nome} não respondeu como esperado (${e.code}). Corre o comando outra vez: é seguro repetir.`,
      );
    }
    throw e;
  }
}

async function main(): Promise<void> {
  const args = parseBackfillArgs(process.argv.slice(2));
  const config = loadConfig();
  try {
    await runBackfill(args, {
      config,
      db: createDb(getPool(config)),
      write: (t) => void process.stdout.write(t),
    });
  } finally {
    await closePool();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((erro: unknown) => {
    // Só mensagens nossas; de resto, um código estável (nunca a mensagem do erro).
    process.stderr.write(
      `${erro instanceof OperatorError ? erro.message : "Erro inesperado. Corre o comando outra vez."}\n`,
    );
    if (!(erro instanceof OperatorError))
      log.error("sync.backfill_cli_failed", { error_code: errorCode(erro) });
    process.exitCode = 1;
  });
}
