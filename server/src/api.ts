// Entrada do serviço api: HTTP (MCP em /mcp, /health) sobre Hono.
import { serve } from "@hono/node-server";
import { loadConfig } from "./config.js";
import { closePool, getPool } from "./db/pool.js";
import { createDb } from "./db/db.js";
import { createApp } from "./http/app.js";
import { assertServiceConfig } from "./http/startup.js";
import { errorCode, log } from "./log.js";
import { createLlmClient, readModel } from "./llm/index.js";
import { createReadTrigger } from "./domain/reading/trigger.js";
import { createRagSearch, warmUp } from "./embeddings/index.js";
import { createOriginalStore } from "./store/index.js";
import { TOOLS } from "./mcp/tools/index.js";

function main(): void {
  const config = loadConfig();
  assertServiceConfig(config);
  const db = createDb(getPool(config));
  // Uma só instância: o driver Drive serializa os puts por instância.
  const store = createOriginalStore(config);
  const llm = createLlmClient(config);
  const rag = createRagSearch(config);
  // O modelo local carrega-se já, em segundo plano: o arranque não espera e a 1.ª pergunta não paga.
  if (rag?.embedder) warmUp(rag.embedder);
  const app = createApp({
    config,
    db,
    store,
    ...(rag ? { rag } : {}),
    // Depois do upload, a leitura arranca em segundo plano (sem chave da Anthropic, fica para o job).
    onDocumentStored: createReadTrigger(
      llm ? { db, store, llm, model: readModel(config) } : undefined,
    ),
  });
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
