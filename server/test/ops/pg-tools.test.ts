import { EventEmitter } from "node:events";
import { PassThrough, Readable } from "node:stream";
import { describe, expect, it } from "vitest";
import { createPgTools, splitPassword } from "../../src/ops/pg-tools.js";

type Chamada = { bin: string; args: string[]; env: NodeJS.ProcessEnv | undefined };

function spawnFalso(chamadas: Chamada[]) {
  return ((bin: string, args: string[], opts: { env?: NodeJS.ProcessEnv }) => {
    chamadas.push({ bin, args, env: opts.env });
    const filho = new EventEmitter() as EventEmitter & { stdout: Readable; stdin: PassThrough };
    filho.stdout = Readable.from([Buffer.from("PostgreSQL 18 ")]);
    filho.stdin = new PassThrough();
    filho.stdin.resume();
    setImmediate(() => filho.emit("close", 0));
    return filho;
  }) as unknown as typeof import("node:child_process").spawn;
}

describe("pg-tools: palavra-passe fora dos argumentos", () => {
  it("splitPassword tira a palavra-passe (descodificada) do URL", () => {
    const r = splitPassword("postgres://dono:p%40ss%2Fw@db.exemplo:5432/x?sslmode=require");
    expect(r.password).toBe("p@ss/w");
    expect(r.url).not.toContain("p%40ss");
    expect(r.url).toContain("sslmode=require");
    expect(splitPassword("postgres://dono@db/x").password).toBeUndefined();
  });

  it("dump e restore passam PGPASSWORD no ambiente e não a deixam nos argumentos", async () => {
    const chamadas: Chamada[] = [];
    const tools = createPgTools({ spawn: spawnFalso(chamadas) });
    const url = "postgres://dono:segredo-unico-123@db.exemplo:5432/x";
    const d = tools.dump(url);
    d.stream.resume();
    await d.done;
    await tools.restore(url, Readable.from([Buffer.from("x")]));
    expect(chamadas).toHaveLength(2);
    for (const c of chamadas) {
      expect(c.args.join(" ")).not.toContain("segredo-unico-123");
      expect(c.env?.["PGPASSWORD"]).toBe("segredo-unico-123");
    }
  });
});
