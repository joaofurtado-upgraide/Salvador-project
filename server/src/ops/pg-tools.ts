// Ferramentas do cliente Postgres (`pg_dump`, `pg_restore`) como processos filhos, em streaming.
// Nunca se lê o dump para memória nem se regista a saída das ferramentas (pode ter nomes de dados).
import { spawn } from "node:child_process";
import { once } from "node:events";
import type { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { BackupCryptoError } from "./backup-crypto.js";
import { BackupError } from "./errors.js";

export interface RunningDump {
  stream: Readable;
  /** Resolve quando o `pg_dump` termina com código 0; rejeita com `pg_dump_failed` caso contrário. */
  done: Promise<void>;
}

export interface PgTools {
  /** Versão principal do binário `pg_dump`. */
  dumpMajor(): Promise<number>;
  /** Versão principal do binário `pg_restore`. */
  restoreMajor(): Promise<number>;
  dump(url: string): RunningDump;
  /** Corre `pg_restore` (uma só transação, pára no primeiro erro) com o dump em `input`. */
  restore(url: string, input: Readable): Promise<void>;
}

export interface PgToolsOptions {
  /** Substituto de `child_process.spawn` (testes). */
  spawn?: typeof spawn;
  /** Comando e argumentos iniciais do `pg_dump`. Omissão: `[dumpPath ?? "pg_dump"]`. */
  dumpCommand?: string[];
  /** Caminho do `pg_dump` (BACKUP_PG_DUMP_PATH, lido no config); omissão: `pg_dump` no PATH. */
  dumpPath?: string;
  restoreCommand?: string[];
}

type Arranque = (
  cmd: string[],
  args: string[],
  stdio: ["pipe" | "ignore", "pipe" | "ignore", "ignore"],
  password?: string,
) => ReturnType<typeof spawn>;

/**
 * Separa a palavra-passe do URL: vai por `PGPASSWORD` (variável de ambiente do processo filho), nunca
 * nos argumentos, que ficam visíveis na lista de processos.
 */
export function splitPassword(url: string): { url: string; password: string | undefined } {
  const u = new URL(url);
  const password = u.password === "" ? undefined : decodeURIComponent(u.password);
  u.password = "";
  return { url: u.toString(), password };
}

function criarArranque(spawnFn: typeof spawn): Arranque {
  return (cmd, args, stdio, password) => {
    const [bin, ...inicio] = cmd;
    return spawnFn(bin!, [...inicio, ...args], {
      stdio,
      env: password === undefined ? process.env : { ...process.env, PGPASSWORD: password },
    });
  };
}

type Filho = ReturnType<typeof spawn>;

function falhaDeArranque(filho: Filho): Promise<never> {
  return once(filho, "error").then(([erro]) => {
    const e = erro as NodeJS.ErrnoException;
    throw new BackupError(
      e.code === "ENOENT" ? "pg_tool_not_found" : "pg_tool_version_unknown",
      "Não foi possível arrancar a ferramenta do Postgres (confirmar a instalação do cliente).",
    );
  });
}

/** "pg_dump (PostgreSQL) 18.1 (Debian ...)" -> 18. */
export function parsePgMajor(saida: string): number {
  const m = /\(PostgreSQL\)\s+(\d+)/.exec(saida);
  if (!m) throw new BackupError("pg_tool_version_unknown", "Versão do cliente Postgres ilegível.");
  return Number(m[1]);
}

async function versaoPrincipal(arrancar: Arranque, cmd: string[]): Promise<number> {
  const filho = arrancar(cmd, ["--version"], ["ignore", "pipe", "ignore"]);
  const arranque = falhaDeArranque(filho);
  arranque.catch(() => undefined);
  let saida = "";
  filho.stdout!.on("data", (d: Buffer) => (saida += d.toString("utf8")));
  const [codigo] = (await Promise.race([once(filho, "close"), arranque])) as [number | null];
  if (codigo !== 0) {
    throw new BackupError("pg_tool_version_unknown", "A ferramenta do Postgres não respondeu.");
  }
  return parsePgMajor(saida);
}

export function createPgTools(options: PgToolsOptions = {}): PgTools {
  const arrancar = criarArranque(options.spawn ?? spawn);
  const dumpCmd = options.dumpCommand ?? [options.dumpPath ?? "pg_dump"];
  const restoreCmd = options.restoreCommand ?? ["pg_restore"];
  return {
    dumpMajor: () => versaoPrincipal(arrancar, dumpCmd),
    restoreMajor: () => versaoPrincipal(arrancar, restoreCmd),
    dump(url) {
      // Formato custom (restauro seletivo e comprimido); sem dono, o restauro fica com quem o corre.
      const alvo = splitPassword(url);
      const filho = arrancar(
        dumpCmd,
        ["--format=custom", "--no-owner", `--dbname=${alvo.url}`],
        ["ignore", "pipe", "ignore"],
        alvo.password,
      );
      const done = Promise.race([
        falhaDeArranque(filho),
        once(filho, "close").then(([codigo]) => {
          if (codigo !== 0) throw new BackupError("pg_dump_failed", "O pg_dump falhou.");
        }),
      ]);
      done.catch(() => undefined); // quem espera trata; evita rejeição sem tratamento
      return { stream: filho.stdout!, done };
    },
    async restore(url, input) {
      const alvo = splitPassword(url);
      const filho = arrancar(
        restoreCmd,
        ["--no-owner", "--single-transaction", "--exit-on-error", `--dbname=${alvo.url}`],
        ["pipe", "ignore", "ignore"],
        alvo.password,
      );
      const fim = Promise.race([
        falhaDeArranque(filho),
        once(filho, "close").then(([codigo]) => {
          if (codigo !== 0) throw new BackupError("pg_restore_failed", "O pg_restore falhou.");
        }),
      ]);
      fim.catch(() => undefined);
      // Se o pg_restore morre, o pipe da entrada rebenta com EPIPE: o erro útil é o do `fim`.
      const entrada = pipeline(input, filho.stdin!).catch((erro: unknown) => erro);
      const erroEntrada = await entrada;
      try {
        await fim;
      } catch (erro) {
        // Backup adulterado: o erro útil é o da desencriptação, não o do pg_restore que ficou sem entrada.
        throw erroEntrada instanceof BackupCryptoError ? erroEntrada : erro;
      }
      if (erroEntrada) throw erroEntrada;
    },
  };
}
