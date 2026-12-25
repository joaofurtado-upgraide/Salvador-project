import { z } from "zod";
import { OperatorError } from "./domain/errors.js";
import { isValidEncryptionKey } from "./oauth/crypto.js";
import { BACKUP_RESTORE_VARS } from "./ops/backup-vars.js";

/** Interruptor: aceita true/false/1/0 sem distinguir maiúsculas (em emergência, "False" ou "0" têm de funcionar). */
function booleanFlag(porOmissao: "true" | "false") {
  return z
    .string()
    .trim()
    .toLowerCase()
    .pipe(z.enum(["true", "false", "1", "0"]))
    .default(porOmissao)
    .transform((v) => v === "true" || v === "1");
}

const esquema = z
  .object({
    NODE_ENV: z.enum(["development", "test", "staging", "production"]).default("development"),
    // Que serviço corre a imagem única (src/start.ts): api ou jobs. Só o start.ts a exige; os pontos de
    // entrada diretos (dist/api.js, dist/jobs.js) e os testes funcionam sem ela.
    HH_SERVICE: z.enum(["api", "jobs"]).optional(),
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
    // Chave HMAC das ligações assinadas do dossiê (E6, 15 minutos). Mínimo de 32 caracteres. Sem ela,
    // build_dossier responde com erro claro e GET /v1/dossier/:token dá 404.
    DOSSIER_LINK_KEY: z.string().min(32).optional(),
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
    RAG_ENABLED: booleanFlag("false"),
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
    // Ligações às marcas (iteração 4, D1). Credenciais da app registada em cada marca; só existem em
    // produção (no staging não há marcas ligadas).
    WHOOP_CLIENT_ID: z.string().min(1).optional(),
    WHOOP_CLIENT_SECRET: z.string().min(1).optional(),
    // Tem de ser igual ao registado na app da marca; não precisa de servir nenhuma página.
    WHOOP_REDIRECT_URI: z.url().optional(),
    // URLs da marca (omissão: os oficiais, em oauth/whoop-oauth.ts); os testes apontam para servidores falsos.
    WHOOP_AUTH_URL: z.url().optional(),
    WHOOP_TOKEN_URL: z.url().optional(),
    // Base da API de dados da Whoop (omissão: a oficial, em sync/whoop.ts); os testes apontam para um servidor falso.
    WHOOP_API_URL: z.url().optional(),
    OURA_CLIENT_ID: z.string().min(1).optional(),
    OURA_CLIENT_SECRET: z.string().min(1).optional(),
    OURA_REDIRECT_URI: z.url().optional(),
    OURA_AUTH_URL: z.url().optional(),
    OURA_TOKEN_URL: z.url().optional(),
    // Base da API de dados da Oura (omissão: a oficial, em sync/oura.ts); os testes apontam para um servidor falso.
    OURA_API_URL: z.url().optional(),
    // Interruptor de emergência (ADR 0004): false desliga a Oura sem deploy.
    OURA_ENABLED: booleanFlag("true"),
    // 32 bytes em base64 (AES-256-GCM dos tokens OAuth). Obrigatória se houver credenciais de uma marca.
    TOKEN_ENCRYPTION_KEY: z.string().min(1).optional(),
    // Backups (INF-7): bucket S3 próprio (nunca o dos originais), ligação à base com permissão de leitura
    // total (dono do esquema) e chave AES-256-GCM própria. Definem-se todas em conjunto, ou nenhuma.
    BACKUP_DATABASE_URL: z.string().min(1).optional(),
    BACKUP_ENCRYPTION_KEY: z.string().min(1).optional(),
    BACKUP_S3_ENDPOINT: z.string().min(1).optional(),
    BACKUP_S3_BUCKET: z.string().min(1).optional(),
    BACKUP_S3_REGION: z.string().min(1).optional(),
    BACKUP_S3_ACCESS_KEY_ID: z.string().min(1).optional(),
    BACKUP_S3_SECRET_ACCESS_KEY: z.string().min(1).optional(),
    // Caminho do `pg_dump`, se não estiver no PATH (opcional; fora do conjunto BACKUP_*).
    BACKUP_PG_DUMP_PATH: z.string().min(1).optional(),
    // Dead man's switch: URL (https) chamado depois de cada backup bem-sucedido. Opcional e fora do
    // conjunto BACKUP_*: é um segredo, nunca vai para o log.
    BACKUP_HEARTBEAT_URL: z
      .url({ protocol: /^https$/, message: "BACKUP_HEARTBEAT_URL tem de ser um URL https" })
      .optional(),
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
  )
  .refine((c) => (c.WHOOP_CLIENT_ID === undefined) === (c.WHOOP_CLIENT_SECRET === undefined), {
    message: "WHOOP_CLIENT_ID e WHOOP_CLIENT_SECRET definem-se em conjunto",
    path: ["WHOOP_CLIENT_SECRET"],
  })
  .refine((c) => (c.OURA_CLIENT_ID === undefined) === (c.OURA_CLIENT_SECRET === undefined), {
    message: "OURA_CLIENT_ID e OURA_CLIENT_SECRET definem-se em conjunto",
    path: ["OURA_CLIENT_SECRET"],
  })
  .refine(
    (c) =>
      (c.WHOOP_CLIENT_ID === undefined && c.OURA_CLIENT_ID === undefined) ||
      c.TOKEN_ENCRYPTION_KEY !== undefined,
    {
      message: "Há credenciais de uma marca: falta TOKEN_ENCRYPTION_KEY",
      path: ["TOKEN_ENCRYPTION_KEY"],
    },
  )
  .refine(
    (c) => c.TOKEN_ENCRYPTION_KEY === undefined || isValidEncryptionKey(c.TOKEN_ENCRYPTION_KEY),
    {
      message: "TOKEN_ENCRYPTION_KEY tem de ser 32 bytes em base64",
      path: ["TOKEN_ENCRYPTION_KEY"],
    },
  )
  .refine(
    (c) => {
      const definidas = BACKUP_RESTORE_VARS.filter((v) => c[v] !== undefined).length;
      if (definidas !== 0 && definidas !== BACKUP_RESTORE_VARS.length) return false;
      // A ligação à base é do backup; sem o bucket e a chave não faz sentido sozinha.
      return definidas > 0 || c.BACKUP_DATABASE_URL === undefined;
    },
    {
      message:
        "As variáveis BACKUP_* definem-se em conjunto (BACKUP_DATABASE_URL, só para o backup)",
      path: ["BACKUP_ENCRYPTION_KEY"],
    },
  )
  .refine(
    (c) => c.BACKUP_ENCRYPTION_KEY === undefined || isValidEncryptionKey(c.BACKUP_ENCRYPTION_KEY),
    {
      message: "BACKUP_ENCRYPTION_KEY tem de ser 32 bytes em base64",
      path: ["BACKUP_ENCRYPTION_KEY"],
    },
  )
  .refine(
    (c) =>
      c.BACKUP_ENCRYPTION_KEY === undefined || c.BACKUP_ENCRYPTION_KEY !== c.TOKEN_ENCRYPTION_KEY,
    {
      message: "BACKUP_ENCRYPTION_KEY tem de ser diferente de TOKEN_ENCRYPTION_KEY",
      path: ["BACKUP_ENCRYPTION_KEY"],
    },
  )
  .refine(
    (c) =>
      c.NODE_ENV === "development" ||
      c.NODE_ENV === "test" ||
      [c.WHOOP_AUTH_URL, c.WHOOP_TOKEN_URL, c.OURA_AUTH_URL, c.OURA_TOKEN_URL].every(
        (u) => u === undefined || u.startsWith("https://"),
      ),
    { message: "Os URLs das marcas têm de ser https", path: ["WHOOP_TOKEN_URL"] },
  )
  .refine(
    (c) =>
      c.NODE_ENV === "development" ||
      c.NODE_ENV === "test" ||
      c.WHOOP_API_URL === undefined ||
      c.WHOOP_API_URL.startsWith("https://"),
    { message: "O URL da API da Whoop tem de ser https", path: ["WHOOP_API_URL"] },
  )
  .refine(
    (c) =>
      c.NODE_ENV === "development" ||
      c.NODE_ENV === "test" ||
      c.OURA_API_URL === undefined ||
      c.OURA_API_URL.startsWith("https://"),
    { message: "O URL da API da Oura tem de ser https", path: ["OURA_API_URL"] },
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
    throw new OperatorError(`Configuração inválida nas variáveis: ${nomes.join(", ")}`);
  }
  return Object.freeze(resultado.data);
}
