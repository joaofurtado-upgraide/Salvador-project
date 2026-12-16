import { z } from "zod";

const esquema = z
  .object({
    NODE_ENV: z.enum(["development", "test", "staging", "production"]).default("development"),
    PORT: z.coerce.number().int().min(1).max(65535).default(3000),
    LOG_LEVEL: z.enum(["debug", "info", "warn", "error"]).default("info"),
    // Ligação da aplicação (papel hh_app). Opcional aqui: quem a usa (getPool) exige-a.
    DATABASE_URL: z.string().min(1).optional(),
    // Ligação do dono do esquema, só para migrações e setup do papel.
    MIGRATION_DATABASE_URL: z.string().min(1).optional(),
    // Palavra-passe do hh_app, só usada pelo comando db:app-role.
    APP_DB_PASSWORD: z.string().min(1).optional(),
    // Um ou dois hashes SHA-256 (hex) da chave do conector, separados por vírgula (rotação).
    // Opcional aqui; o arranque do serviço api exige-a.
    MCP_API_KEY_SHA256: z.string().min(1).optional(),
    // Um ou dois hashes SHA-256 (hex) do token dos Atalhos do iPhone (/v1), separados por vírgula.
    // Opcional aqui; obrigatório em staging e production (verificado no arranque do serviço api).
    SHORTCUTS_TOKEN_SHA256: z.string().min(1).optional(),
    // Nomes de anfitrião públicos aceites em /mcp (proteção contra DNS rebinding), separados por vírgula.
    PUBLIC_HOSTNAMES: z.string().optional(),
    // Onde ficam os originais (PDF, fotografias): Drive partilhado, bucket S3 ou memória (só testes/desenvolvimento).
    // Opcional aqui; obrigatório em staging e production (verificado no arranque do serviço api).
    ORIGINAL_STORE: z.enum(["drive", "s3", "memory"]).optional(),
    // Driver drive: JSON da conta de serviço (em claro ou em base64), Drive partilhado e, em produção,
    // o utilizador a representar (delegação ao nível do domínio).
    GOOGLE_SERVICE_ACCOUNT_JSON: z.string().min(1).optional(),
    DRIVE_SHARED_DRIVE_ID: z.string().min(1).optional(),
    DRIVE_IMPERSONATE: z.string().min(1).optional(),
    // Driver s3: bucket (o do Railway, ou compatível com S3).
    S3_ENDPOINT: z.string().min(1).optional(),
    S3_BUCKET: z.string().min(1).optional(),
    S3_REGION: z.string().min(1).optional(),
    S3_ACCESS_KEY_ID: z.string().min(1).optional(),
    S3_SECRET_ACCESS_KEY: z.string().min(1).optional(),
    // Leitura de documentos (D4) e frase do dia: chave da API da Anthropic (opcional; sem ela a leitura fica por configurar).
    ANTHROPIC_API_KEY: z.string().min(1).optional(),
    // Modelo que lê os documentos (ADR 0005).
    LLM_MODEL_READ: z.string().min(1).optional(),
    // Modelo da frase do dia (omissão claude-opus-5-5, em llm/index.ts).
    LLM_MODEL_INSIGHT: z.string().min(1).optional(),
    // Preço por milhão de tokens (USD), para modelos fora da tabela de llm/pricing.ts ou para a sobrepor.
    LLM_PRICE_INPUT_USD_PER_MTOK: z.coerce.number().positive().optional(),
    LLM_PRICE_OUTPUT_USD_PER_MTOK: z.coerce.number().positive().optional(),
    // RAG (iteração 3): sem RAG_ENABLED=true o job index_archive não corre e a pesquisa fica só por texto.
    RAG_ENABLED: z
      .enum(["true", "false"])
      .default("false")
      .transform((v) => v === "true"),
    // Fornecedor dos embeddings: fake (só testes), local (modelo aberto no processo) ou voyage (API).
    EMBEDDINGS_DRIVER: z.enum(["fake", "local", "voyage"]).default("local"),
    // Modelo do driver (local: Xenova/multilingual-e5-small; voyage: voyage-4).
    EMBEDDINGS_MODEL: z.string().min(1).optional(),
    // Pasta onde o driver local guarda os pesos do modelo (fora do repositório).
    EMBEDDINGS_CACHE_DIR: z.string().min(1).optional(),
    // Tempo máximo para o embedding da pergunta na pesquisa; ao fim disto a pesquisa fica só por texto.
    EMBEDDINGS_QUERY_TIMEOUT_MS: z.coerce.number().int().min(100).max(30_000).default(2000),
    // Distância de cosseno máxima para um documento que só o ramo vetorial trouxe. Sem valor, usa a
    // calibrada para o modelo (embeddings/index.ts) ou nenhuma.
    EMBEDDINGS_MAX_DISTANCE: z.coerce.number().positive().max(2).optional(),
    // Chave da API da Voyage AI (obrigatória com EMBEDDINGS_DRIVER=voyage).
    VOYAGE_API_KEY: z.string().min(1).optional(),
  })
  .refine((c) => c.EMBEDDINGS_DRIVER !== "voyage" || c.VOYAGE_API_KEY !== undefined, {
    message: "EMBEDDINGS_DRIVER=voyage exige VOYAGE_API_KEY",
    path: ["VOYAGE_API_KEY"],
  })
  .refine(
    (c) =>
      c.EMBEDDINGS_DRIVER !== "voyage" ||
      c.EMBEDDINGS_MODEL === undefined ||
      c.EMBEDDINGS_MODEL.startsWith("voyage"),
    { message: "EMBEDDINGS_MODEL não é um modelo da Voyage", path: ["EMBEDDINGS_MODEL"] },
  );

export type Config = Readonly<z.infer<typeof esquema>>;

/**
 * Lê e valida a configuração a partir das variáveis de ambiente.
 * Em caso de erro, a mensagem só traz os nomes das variáveis, nunca os valores (QR1).
 */
export function loadConfig(env: Record<string, string | undefined> = process.env): Config {
  const resultado = esquema.safeParse(env);
  if (!resultado.success) {
    const nomes = [...new Set(resultado.error.issues.map((i) => String(i.path[0] ?? "?")))];
    throw new Error(`Configuração inválida nas variáveis: ${nomes.join(", ")}`);
  }
  return Object.freeze(resultado.data);
}
