import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const SRC = resolve(dirname(fileURLToPath(import.meta.url)), "../../src");

/** Imports relativos de um ficheiro de src/ (estáticos, dinâmicos e re-exports), como caminhos .ts. */
function importsDe(ficheiro: string): string[] {
  const texto = readFileSync(ficheiro, "utf8");
  const saida: string[] = [];
  const re = /(?:from|import)\s*\(?\s*["'](\.{1,2}\/[^"']+)["']/g;
  for (const m of texto.matchAll(re)) {
    const alvo = resolve(dirname(ficheiro), (m[1] as string).replace(/\.js$/, ".ts"));
    if (existsSync(alvo)) saida.push(alvo);
  }
  return saida;
}

/**
 * O registo de ferramentas é infraestrutura partilhada por todas as ferramentas (recebe as
 * dependências do RAG para a search_archive): não se segue, mas confirma-se que não lê pedaços.
 */
const REGISTO = resolve(SRC, "mcp/registry.ts");

/** Todos os ficheiros de src/ alcançáveis a partir de `raizes` pelos imports relativos. */
function alcancaveis(raizes: string[]): string[] {
  const vistos = new Set<string>();
  const pilha = [...raizes];
  while (pilha.length > 0) {
    const f = pilha.pop() as string;
    if (vistos.has(f)) continue;
    vistos.add(f);
    if (f !== REGISTO) pilha.push(...importsDe(f));
  }
  return [...vistos];
}

// QR5: os números vêm de SQL; o RAG só mexe na ordem e na escolha de documentos.
describe("QR5: as ferramentas numéricas não leem pedaços do RAG", () => {
  const raizes = [
    "domain/labs-read.ts",
    "domain/metrics-read.ts",
    "mcp/tools/get-labs.ts",
    "mcp/tools/get-metrics.ts",
  ].map((f) => resolve(SRC, f));
  const todos = alcancaveis(raizes);

  it("segue os imports transitivos (inclui os ficheiros de partida e os seus helpers)", () => {
    expect(todos.length).toBeGreaterThan(raizes.length);
    for (const r of raizes) expect(todos).toContain(r);
  });

  it("nenhum ficheiro alcançável lê archive_chunk, embeddings ou o RAG", () => {
    for (const f of todos) {
      const texto = readFileSync(f, "utf8");
      if (f === REGISTO) expect(texto, f).not.toMatch(/archive_chunk/);
      else expect(texto, f).not.toMatch(/archive_chunk|embeddings\/|domain\/rag|\/rag\//);
    }
  });

  it("nenhum ficheiro alcançável é o domínio do arquivo nem o da indexação", () => {
    const nomes = todos.map((f) => f.replace(SRC, "").replaceAll("\\", "/"));
    expect(nomes).not.toContain("/domain/archive.ts");
    expect(nomes.some((n) => n.startsWith("/domain/rag/") || n.startsWith("/embeddings/"))).toBe(
      false,
    );
  });
});
