// Entrada do serviço api: HTTP (MCP em /mcp, /health) sobre Hono.
import { serve } from "@hono/node-server";
import { loadConfig } from "./config.js";
import { closePool, getPool } from "./db/pool.js";
import { createDb } from "./db/db.js";
import { createApp } from "./http/app.js";
import { assertServiceConfig } from "./http/startup.js";
import { errorCode, log } from "./log.js";
import { TOOLS } from "./mcp/tools/index.js";

function main(): void {
  const config = loadConfig();
  assertServiceConfig(config);
  const app = createApp({ config, db: createDb(getPool(config)) });
  const server = serve({ fetch: app.fetch, port: config.PORT }, () => {
    log.info("api.started", { count: TOOLS.length });
  });

  const parar = (): void => {
    server.close(() => {
      closePool()
        .catch(() => undefined)
        .finally(() => process.exit(0));
    });
  };
  process.once("SIGTERM", parar);
  process.once("SIGINT", parar);
}

try {
  main();
} catch (erro: unknown) {
  log.error("api.start_failed", {
    error_code: errorCode(erro),
  });
  process.exit(1);
}
