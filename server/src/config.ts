import { z } from "zod";

const esquema = z.object({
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
});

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
