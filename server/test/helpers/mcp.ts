import { createHash, randomBytes } from "node:crypto";
import type { Hono } from "hono";

export function novaChave(): { key: string; sha256: string } {
  const key = `hh_mcp_${randomBytes(32).toString("base64url")}`;
  return { key, sha256: createHash("sha256").update(key).digest("hex") };
}

/** Token dos Atalhos (hh_sc_…) e o hash a configurar em SHORTCUTS_TOKEN_SHA256. */
export function novoTokenAtalhos(): { token: string; sha256: string } {
  const token = `hh_sc_${randomBytes(32).toString("base64url")}`;
  return { token, sha256: createHash("sha256").update(token).digest("hex") };
}

export interface RpcResposta {
  status: number;
  headers: Headers;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  body: any;
}

/** Lê uma resposta JSON-RPC, seja JSON simples ou um evento SSE. */
export async function lerResposta(res: Response): Promise<RpcResposta> {
  const texto = await res.text();
  let corpo: unknown = null;
  if (res.headers.get("content-type")?.includes("text/event-stream")) {
    const dados = texto
      .split("\n")
      .filter((l) => l.startsWith("data:"))
      .map((l) => l.slice(5).trim())
      .filter((l) => l.length > 0);
    const ultimo = dados.at(-1);
    corpo = ultimo ? JSON.parse(ultimo) : null;
  } else if (texto.length > 0) {
    corpo = JSON.parse(texto);
  }
  return { status: res.status, headers: res.headers, body: corpo };
}

export async function rpc(
  app: Hono,
  key: string | null,
  method: string,
  params: Record<string, unknown> = {},
  id = 1,
): Promise<RpcResposta> {
  const headers: Record<string, string> = {
    // Pedidos HTTP reais trazem sempre Host; app.request() não o acrescenta sozinho.
    Host: "localhost",
    "Content-Type": "application/json",
    Accept: "application/json, text/event-stream",
  };
  if (key) headers["Authorization"] = `Bearer ${key}`;
  const res = await app.request("/mcp", {
    method: "POST",
    headers,
    body: JSON.stringify({ jsonrpc: "2.0", id, method, params }),
  });
  return lerResposta(res);
}

export const INIT_PARAMS = {
  protocolVersion: "2025-06-18",
  capabilities: {},
  clientInfo: { name: "teste", version: "0.0.0" },
};
