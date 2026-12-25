// Fábrica do servidor MCP: uma instância nova por pedido (sem estado).
import { McpServer } from "@modelcontextprotocol/server";
import { INSTRUCTIONS } from "./instructions.js";
import { TOOLS } from "./tools/index.js";
import type { ToolDeps } from "./registry.js";

export const SERVER_NAME = "health-hub";

export function createMcpServer(deps: ToolDeps): McpServer {
  const server = new McpServer(
    { name: SERVER_NAME, version: "0.0.0" },
    {
      instructions: INSTRUCTIONS,
      // Sem isto o SDK escreveria no console; os erros relevantes passam pelo nosso logger.
      logger: {},
    },
  );
  for (const tool of TOOLS) tool.register(server, deps);
  return server;
}
