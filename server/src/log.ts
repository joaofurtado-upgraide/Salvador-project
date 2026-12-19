// Único ficheiro do projeto autorizado a escrever diretamente no stdout/stderr (QR3).
// Só passam chaves de uma lista permitida, para nunca vazarem dados de saúde.

export const ALLOWED_LOG_KEYS = [
  "tool",
  "method",
  "path",
  "status",
  "duration_ms",
  "size_bytes",
  "job",
  "step",
  "result",
  "count",
  "cost_usd",
  "model",
  "error_code",
  "request_id",
  "migration",
  "era",
] as const;

type Nivel = "debug" | "info" | "warn" | "error";

const ORDEM: Record<Nivel, number> = { debug: 10, info: 20, warn: 30, error: 40 };
const MAX_STRING = 200;
const EVENTO_VALIDO = /^[a-z0-9_.]+$/;
const permitidas: ReadonlySet<string> = new Set(ALLOWED_LOG_KEYS);

function nivelAtual(): Nivel {
  const valor = process.env["LOG_LEVEL"];
  return valor === "debug" || valor === "info" || valor === "warn" || valor === "error"
    ? valor
    : "info";
}

function filtrar(
  fields: Record<string, unknown>,
): Record<string, string | number | boolean | null> {
  const saida: Record<string, string | number | boolean | null> = {};
  for (const [chave, valor] of Object.entries(fields)) {
    if (!permitidas.has(chave)) continue;
    if (typeof valor === "string") saida[chave] = valor.slice(0, MAX_STRING);
    else if (typeof valor === "number" || typeof valor === "boolean" || valor === null)
      saida[chave] = valor;
  }
  return saida;
}

function escrever(nivel: Nivel, event: string, fields: Record<string, unknown> = {}): void {
  if (ORDEM[nivel] < ORDEM[nivelAtual()]) return;
  const linha = JSON.stringify({
    ...filtrar(fields),
    level: nivel,
    event: EVENTO_VALIDO.test(event) ? event : "invalid_event",
    time: new Date().toISOString(),
  });
  if (nivel === "warn" || nivel === "error") process.stderr.write(`${linha}\n`);
  else process.stdout.write(`${linha}\n`);
}

const CODIGO_VALIDO = /^[A-Za-z0-9_.-]{1,64}$/;

/**
 * Código estável de um erro, seguro para registar (QR3): o `code` do erro (por exemplo o SQLSTATE
 * do pg), senão o do erro de origem (`cause`), senão o nome da classe. Nunca usa a mensagem, que
 * pode trazer valores. Se o código não for só caracteres inofensivos, devolve 'unknown'.
 */
export function errorCode(erro: unknown): string {
  const candidatos: unknown[] = [];
  let atual: unknown = erro;
  for (let i = 0; i < 3 && atual instanceof Error; i++) {
    candidatos.push((atual as { code?: unknown }).code);
    atual = atual.cause;
  }
  if (erro instanceof Error) candidatos.push(erro.name);
  for (const c of candidatos) {
    if (typeof c === "string" && CODIGO_VALIDO.test(c)) return c;
  }
  return "unknown";
}

export const log = {
  debug: (event: string, fields?: Record<string, unknown>) => escrever("debug", event, fields),
  info: (event: string, fields?: Record<string, unknown>) => escrever("info", event, fields),
  warn: (event: string, fields?: Record<string, unknown>) => escrever("warn", event, fields),
  error: (event: string, fields?: Record<string, unknown>) => escrever("error", event, fields),
};
