// Driver local: modelo aberto a correr no próprio processo (@huggingface/transformers, ONNX em CPU).
// Nenhum texto sai do servidor. O modelo descarrega-se na primeira chamada (cerca de 120 MB) para a
// pasta de cache e fica em memória enquanto o processo viver.
import { homedir } from "node:os";
import { join } from "node:path";
import { l2normalize, type EmbedKind, type Embedder } from "./embedder.js";

export const DEFAULT_LOCAL_MODEL = "Xenova/multilingual-e5-small";
/** Commits do Hugging Face fixados: o mesmo modelo dá sempre os mesmos vetores (e é descarregado desse commit). */
export const PINNED_REVISIONS: Readonly<Record<string, string>> = {
  "Xenova/multilingual-e5-small": "761b726dd34fb83930e26aab4e9ac3899aa1fa78",
};
export const LOCAL_DTYPE = "q8";
/** Versão do @huggingface/transformers (fixa em package.json; um teste confere). */
export const TRANSFORMERS_VERSION = "4.3.2";
const LOCAL_BATCH = 16;

/** O que usamos do pipeline "feature-extraction" (injetável nos testes). */
export type FeaturePipeline = (
  texts: string[],
  options: { pooling: "mean"; normalize: boolean },
) => Promise<{ tolist(): number[][] }>;

export interface LocalEmbedderOptions {
  model?: string;
  cacheDir?: string;
  /** Carrega o pipeline; omissão: o do @huggingface/transformers. */
  loadPipeline?: (
    model: string,
    cacheDir: string,
    revision: string | undefined,
  ) => Promise<FeaturePipeline>;
  /** Commit do modelo; omissão: o fixado em PINNED_REVISIONS (se houver). */
  revision?: string;
}

export function defaultCacheDir(): string {
  return join(homedir(), ".cache", "health-hub-models");
}

async function loadTransformers(
  model: string,
  cacheDir: string,
  revision: string | undefined,
): Promise<FeaturePipeline> {
  const { pipeline, env } = await import("@huggingface/transformers");
  env.cacheDir = cacheDir;
  const extractor = await pipeline("feature-extraction", model, {
    dtype: LOCAL_DTYPE,
    ...(revision ? { revision } : {}),
  });
  return extractor as unknown as FeaturePipeline;
}

/** Os modelos e5 pedem o prefixo "query: " ou "passage: " no texto; os outros não levam prefixo. */
export function e5Prefix(kind: EmbedKind, model: string): string {
  if (!/e5/i.test(model)) return "";
  return kind === "query" ? "query: " : "passage: ";
}

export class LocalEmbedder implements Embedder {
  /** Nome com a revisão (`nome@12 primeiros caracteres do commit`): vai para archive_chunk.model. */
  readonly model: string;
  readonly name: string;
  readonly revision: string | undefined;
  readonly info: Record<string, string>;
  /** Só se sabe depois do primeiro lote; os modelos suportados têm 384 (multilingual-e5-small). */
  dimensions = 384;
  private readonly cacheDir: string;
  private readonly load: NonNullable<LocalEmbedderOptions["loadPipeline"]>;
  private pipe: Promise<FeaturePipeline> | undefined;

  constructor(opts: LocalEmbedderOptions = {}) {
    this.name = opts.model ?? DEFAULT_LOCAL_MODEL;
    this.revision = opts.revision ?? PINNED_REVISIONS[this.name];
    this.model = this.revision ? `${this.name}@${this.revision.slice(0, 12)}` : this.name;
    this.info = {
      model: this.name,
      revision: this.revision ?? "main",
      dtype: LOCAL_DTYPE,
      transformers: TRANSFORMERS_VERSION,
    };
    this.cacheDir = opts.cacheDir ?? defaultCacheDir();
    this.load = opts.loadPipeline ?? loadTransformers;
  }

  private pipeline(): Promise<FeaturePipeline> {
    // Cache por instância (a fábrica só cria uma por processo); uma falha de carregamento tenta de novo.
    this.pipe ??= this.load(this.name, this.cacheDir, this.revision).catch((e: unknown) => {
      this.pipe = undefined;
      throw e;
    });
    return this.pipe;
  }

  async embed(texts: string[], kind: EmbedKind): Promise<number[][]> {
    if (texts.length === 0) return [];
    const pipe = await this.pipeline();
    const prefixo = e5Prefix(kind, this.name);
    const saida: number[][] = [];
    for (let i = 0; i < texts.length; i += LOCAL_BATCH) {
      const lote = texts.slice(i, i + LOCAL_BATCH).map((t) => prefixo + t);
      const r = await pipe(lote, { pooling: "mean", normalize: true });
      for (const v of r.tolist()) saida.push(l2normalize(v));
    }
    const primeiro = saida[0];
    if (primeiro) this.dimensions = primeiro.length;
    return saida;
  }
}
