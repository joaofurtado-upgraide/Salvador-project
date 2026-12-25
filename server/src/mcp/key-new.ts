// Ferramenta de operador: gera uma chave (conector MCP ou Atalhos do iPhone) e o hash a guardar na
// variável de ambiente do serviço api. Usa process.stdout.write (não console) e nunca regista a chave.
//   pnpm --filter @health-hub/server key:new                    -> hh_mcp_…  (MCP_API_KEY_SHA256)
//   pnpm --filter @health-hub/server key:new --kind shortcuts   -> hh_sc_…   (SHORTCUTS_TOKEN_SHA256)
import { createHash, randomBytes } from "node:crypto";
import { pathToFileURL } from "node:url";
import { OperatorError } from "../domain/errors.js";

export type KeyKind = "mcp" | "shortcuts";

const TIPOS: Record<KeyKind, { prefix: string; variable: string; destino: string }> = {
  mcp: { prefix: "hh_mcp_", variable: "MCP_API_KEY_SHA256", destino: "no Claude" },
  shortcuts: {
    prefix: "hh_sc_",
    variable: "SHORTCUTS_TOKEN_SHA256",
    destino: "nos Atalhos do iPhone",
  },
};

/** Lê `--kind mcp|shortcuts` (ou `--kind=…`); omissão: mcp. */
export function parseKind(args: string[]): KeyKind {
  let valor: string | undefined;
  for (let i = 0; i < args.length; i++) {
    const a = args[i] ?? "";
    if (a === "--kind") {
      valor = args[i + 1];
      if (valor === undefined)
        throw new OperatorError("Falta o valor de --kind (mcp ou shortcuts).");
    } else if (a.startsWith("--kind=")) valor = a.slice("--kind=".length);
  }
  if (valor === undefined) return "mcp";
  if (valor === "mcp" || valor === "shortcuts") return valor;
  throw new OperatorError("--kind tem de ser mcp ou shortcuts.");
}

export function buildKeyOutput(kind: KeyKind): { key: string; sha256: string; variable: string } {
  const t = TIPOS[kind];
  const key = `${t.prefix}${randomBytes(32).toString("base64url")}`;
  return {
    key,
    sha256: createHash("sha256").update(key).digest("hex"),
    variable: t.variable,
  };
}

function main(): void {
  const kind = parseKind(process.argv.slice(2));
  const { key, sha256, variable } = buildKeyOutput(kind);
  process.stdout.write(
    `Chave (guardar no cofre e configurar ${TIPOS[kind].destino}, não fica registada em lado nenhum):\n${key}\n\n` +
      `${variable} (variável de ambiente do serviço api):\n${sha256}\n`,
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    main();
  } catch (e) {
    process.stderr.write(`${e instanceof OperatorError ? e.message : "Erro inesperado."}\n`);
    process.exit(1);
  }
}
