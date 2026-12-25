import { readdirSync, readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { describe, expect, it } from "vitest";

const SRC = join(import.meta.dirname, "..", "src");
const PERMITIDAS = ["domain", "db", "seed"];

// Só SQL de escrita real: palavras comuns ("update the", "delete from the list") não casam.
const PADROES_ESCRITA = [
  /\binsert\s+into\b/i,
  /\bupdate\s+\w+(\.\w+)?\s+set\b/i,
  /\bdelete\s+from\b/i,
  /\btruncate\s/i,
];

function encontrarEscritaSql(texto: string): string[] {
  return PADROES_ESCRITA.filter((p) => p.test(texto)).map((p) => p.source);
}

function ficheiros(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory()
      ? ficheiros(join(dir, e.name))
      : e.name.endsWith(".ts")
        ? [join(dir, e.name)]
        : [],
  );
}

describe("arquitetura: escrita só nos casos de uso", () => {
  it("o detetor reconhece SQL de escrita (autoverificação)", () => {
    expect(
      encontrarEscritaSql("await q('INSERT INTO factos.measurement (x) values (1)')"),
    ).not.toEqual([]);
    expect(encontrarEscritaSql("update factos.measurement\n set a = 1")).not.toEqual([]);
    expect(encontrarEscritaSql("delete  from arquivo.note")).not.toEqual([]);
    expect(encontrarEscritaSql("TRUNCATE factos.intake")).not.toEqual([]);
  });

  it("o detetor ignora texto normal", () => {
    expect(encontrarEscritaSql("// vamos update the docs e insert the value")).toEqual([]);
    expect(encontrarEscritaSql("select * from factos.measurement")).toEqual([]);
    expect(encontrarEscritaSql("updated_at, inserted, deleted")).toEqual([]);
  });

  it("nenhum ficheiro fora de domain/, db/ e seed/ tem SQL de escrita", () => {
    const todos = ficheiros(SRC);
    expect(todos.length).toBeGreaterThan(0);
    const infratores = todos
      .filter((f) => !PERMITIDAS.includes(relative(SRC, f).split(sep)[0] ?? ""))
      .filter((f) => encontrarEscritaSql(readFileSync(f, "utf8")).length > 0)
      .map((f) => relative(SRC, f));
    expect(infratores).toEqual([]);
  });
});
