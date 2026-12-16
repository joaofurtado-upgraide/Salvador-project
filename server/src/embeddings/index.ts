import type { Config } from "../config.js";
import type { SearchDeps } from "../domain/archive.js";
import { errorCode, log } from "../log.js";
import { EmbeddingsError, type EmbedKind, type Embedder } from "./embedder.js";
import { FakeEmbedder } from "./fake.js";
import { DEFAULT_LOCAL_MODEL, LocalEmbedder, PINNED_REVISIONS } from "./local.js";
import { VoyageEmbedder } from "./voyage.js";

export type { Embedder, EmbedKind } from "./embedder.js";
export { EmbeddingsError } from "./embedder.js";

/**
 * Distância de cosseno máxima (`<=>`) de um pedaço para o documento entrar só pelo ramo vetorial,
 * por modelo e revisão (o nome completo do embedder). Calibrada na avaliação (ADR 0005); um modelo
 * sem valor aqui (nem EMBEDDINGS_MAX_DISTANCE) não leva limiar.
 */
export const DEFAULT_MAX_DISTANCE: Readonly<Record<string, number>> = {
  [`${DEFAULT_LOCAL_MODEL}@${(PINNED_REVISIONS[DEFAULT_LOCAL_MODEL] as string).slice(0, 12)}`]: 0.23,
};

/** Embedding com tempo limite: ao fim de `ms` falha com `embeddings_timeout` (o pedido continua em curso). */
export async function embedWithTimeout(
  embedder: Embedder,
  texts: string[],
  kind: EmbedKind,
  ms: number,
): Promise<number[][]> {
  let temporizador: NodeJS.Timeout | undefined;
  const limite = new Promise<never>((_, rejeitar) => {
    temporizador = setTimeout(() => rejeitar(new EmbeddingsError("embeddings_timeout")), ms);
  });
  try {
    return await Promise.race([embedder.embed(texts, kind), limite]);
  } finally {
    clearTimeout(temporizador);
  }
}

/** O que `searchArchive` precisa: embedder, tempo limite da pergunta e limiar de distância. */
export function ragSearchDeps(config: Config, embedder: Embedder): SearchDeps {
  const maxDistance = config.EMBEDDINGS_MAX_DISTANCE ?? DEFAULT_MAX_DISTANCE[embedder.model];
  return {
    embedder,
    timeoutMs: config.EMBEDDINGS_QUERY_TIMEOUT_MS,
    ...(maxDistance !== undefined ? { maxDistance } : {}),
  };
}

/** A pesquisa por significado do processo api: só existe com RAG_ENABLED=true (senão, undefined). */
export function createRagSearch(config: Config): SearchDeps | undefined {
  return config.RAG_ENABLED ? ragSearchDeps(config, createEmbedder(config)) : undefined;
}

/** Carrega o modelo em segundo plano (a primeira pergunta não paga o arranque). Nunca falha. */
export function warmUp(embedder: Embedder): void {
  embedder.embed(["aquecimento"], "query").then(
    () => log.info("embeddings.warm"),
    (erro: unknown) => log.warn("embeddings.warm_failed", { error_code: errorCode(erro) }),
  );
}

// Uma instância por processo: o driver local guarda o modelo carregado em memória.
let partilhado: { chave: string; embedder: Embedder } | undefined;

/** Cria o embedder do driver configurado. Falha com um driver desconhecido ou voyage sem chave. */
export function createEmbedder(config: Config): Embedder {
  const driver = config.EMBEDDINGS_DRIVER;
  const chave = [driver, config.EMBEDDINGS_MODEL ?? "", config.EMBEDDINGS_CACHE_DIR ?? ""].join(
    "|",
  );
  if (partilhado?.chave === chave) return partilhado.embedder;
  let embedder: Embedder;
  switch (driver) {
    case "fake":
      embedder = new FakeEmbedder();
      break;
    case "local":
      embedder = new LocalEmbedder({
        ...(config.EMBEDDINGS_MODEL ? { model: config.EMBEDDINGS_MODEL } : {}),
        ...(config.EMBEDDINGS_CACHE_DIR ? { cacheDir: config.EMBEDDINGS_CACHE_DIR } : {}),
      });
      break;
    case "voyage":
      if (!config.VOYAGE_API_KEY)
        throw new Error("Falta VOYAGE_API_KEY para EMBEDDINGS_DRIVER=voyage");
      embedder = new VoyageEmbedder({
        apiKey: config.VOYAGE_API_KEY,
        ...(config.EMBEDDINGS_MODEL ? { model: config.EMBEDDINGS_MODEL } : {}),
      });
      break;
  }
  partilhado = { chave, embedder };
  return embedder;
}
