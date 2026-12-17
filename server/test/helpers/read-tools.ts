import { loadConfig } from "../../src/config.js";
import { createApp } from "../../src/http/app.js";
import type { Db } from "../../src/db/db.js";
import { novaChave, rpc } from "./mcp.js";

export const ANCORA = "2026-12-14";
/** 10:00 UTC do dia âncora = 10:00 em Lisboa (inverno). */
export const AGORA_TESTE = new Date("2026-12-14T10:00:00.000Z");

export interface Cliente {
  chamar: (name: string, args: Record<string, unknown>) => ReturnType<typeof rpc>;
}

export function criarCliente(
  db: Db,
  now: Date = AGORA_TESTE,
  extra: Partial<Parameters<typeof createApp>[0]> = {},
  /** Variáveis de ambiente a mais para a configuração (ex.: OURA_ENABLED). */
  env: Record<string, string> = {},
): Cliente {
  const { key, sha256 } = novaChave();
  const app = createApp({
    config: loadConfig({ NODE_ENV: "test", MCP_API_KEY_SHA256: sha256, ...env }),
    db,
    now: () => now,
    ...extra,
  });
  return { chamar: (name, args) => rpc(app, key, "tools/call", { name, arguments: args }) };
}

export const media = (xs: number[]): number => xs.reduce((a, b) => a + b, 0) / xs.length;
