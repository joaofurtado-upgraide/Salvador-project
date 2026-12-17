// pg_dump/pg_restore para os testes: os do contentor do Postgres de teste (docker exec), ou os locais.
import { execFileSync } from "node:child_process";
import { inject } from "vitest";
import { createPgTools, type PgTools } from "../../src/ops/pg-tools.js";

function contentorDoServidor(): string | null {
  try {
    const porta = new URL(inject("adminUrl")).port;
    if (!porta) return null;
    const id = execFileSync("docker", ["ps", "-q", "--filter", `publish=${porta}`], {
      encoding: "utf8",
      timeout: 20_000,
    })
      .trim()
      .split("\n")[0];
    return id || null;
  } catch {
    return null;
  }
}

function temLocal(): boolean {
  try {
    execFileSync("pg_dump", ["--version"], { stdio: "ignore", timeout: 10_000 });
    return true;
  } catch {
    return false;
  }
}

/** pg_dump/pg_restore de um contentor Postgres (o servidor está lá dentro em localhost:5432). */
export function dockerTools(id: string): PgTools {
  const dentro = (url: string): string => {
    const u = new URL(url);
    u.hostname = "localhost";
    u.port = "5432";
    return u.toString();
  };
  // `-e PGPASSWORD` sem valor: o docker herda-o do ambiente do processo (não vai nos argumentos).
  const base = createPgTools({
    dumpCommand: ["docker", "exec", "-i", "-e", "PGPASSWORD", id, "pg_dump"],
    restoreCommand: ["docker", "exec", "-i", "-e", "PGPASSWORD", id, "pg_restore"],
  });
  return {
    dumpMajor: base.dumpMajor,
    restoreMajor: base.restoreMajor,
    dump: (url) => base.dump(dentro(url)),
    restore: (url, input) => base.restore(dentro(url), input),
  };
}

/** null = sem pg_dump utilizável (sem Docker nem binário local): o teste deve ficar saltado. */
export function testPgTools(): PgTools | null {
  const id = contentorDoServidor();
  if (id) return dockerTools(id);
  return temLocal() ? createPgTools() : null;
}
