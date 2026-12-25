// Verificações de arranque do serviço api: falha cedo, a nomear a variável, nunca o valor.
import type { Config } from "../config.js";
import { OperatorError } from "../domain/errors.js";
import { allowedHostnames } from "./app.js";
import { assertStoreConfig } from "../store/index.js";
import { hasMalformedKeyHash, parseKeyHashes } from "./auth.js";

export function assertServiceConfig(config: Config): void {
  if (parseKeyHashes(config.MCP_API_KEY_SHA256).length === 0) {
    throw new OperatorError(
      "Falta a variável de ambiente MCP_API_KEY_SHA256 (um ou dois hashes SHA-256 em hex, separados por vírgula).",
    );
  }
  if (hasMalformedKeyHash(config.MCP_API_KEY_SHA256)) {
    throw new OperatorError(
      "A variável MCP_API_KEY_SHA256 tem uma entrada que não é um SHA-256 em hex (64 caracteres).",
    );
  }
  const exigeAtalhos = config.NODE_ENV === "staging" || config.NODE_ENV === "production";
  if (exigeAtalhos && parseKeyHashes(config.SHORTCUTS_TOKEN_SHA256).length === 0) {
    throw new OperatorError(
      "Falta a variável de ambiente SHORTCUTS_TOKEN_SHA256 (um ou dois hashes SHA-256 em hex, separados por vírgula; obrigatória em staging e production).",
    );
  }
  if (hasMalformedKeyHash(config.SHORTCUTS_TOKEN_SHA256)) {
    throw new OperatorError(
      "A variável SHORTCUTS_TOKEN_SHA256 tem uma entrada que não é um SHA-256 em hex (64 caracteres).",
    );
  }
  // QR1: a chave do MCP e o token dos Atalhos têm de ser diferentes (cada um só vale no seu canal).
  const mcp = new Set(parseKeyHashes(config.MCP_API_KEY_SHA256).map((h) => h.toString("hex")));
  if (parseKeyHashes(config.SHORTCUTS_TOKEN_SHA256).some((h) => mcp.has(h.toString("hex")))) {
    throw new OperatorError(
      "MCP_API_KEY_SHA256 e SHORTCUTS_TOKEN_SHA256 têm um hash em comum: a chave do MCP e o token dos Atalhos têm de ser diferentes.",
    );
  }
  const exigeAnfitrioes = config.NODE_ENV === "staging" || config.NODE_ENV === "production";
  if (exigeAnfitrioes && allowedHostnames(config).length === 0) {
    throw new OperatorError(
      "Falta a variável de ambiente PUBLIC_HOSTNAMES (obrigatória em staging e production, protege contra DNS rebinding).",
    );
  }
  assertStoreConfig(config);
}
