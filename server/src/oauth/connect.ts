// Ferramenta de operador: liga (ou religa) a Whoop ou a Oura.
//   pnpm --filter @health-hub/server oauth:connect <whoop|oura>
// Imprime o URL de autorização, pede o URL de retorno completo, troca o código por tokens e grava-os
// encriptados. Sem rotas HTTP. Usa process.stdout.write (não console) e nunca mostra nem regista tokens.
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { createInterface } from "node:readline/promises";
import { pathToFileURL } from "node:url";
import { loadConfig, type Config } from "../config.js";
import { createDb, type Db } from "../db/db.js";
import { closePool, getPool } from "../db/pool.js";
import { saveConnection } from "../domain/connections.js";
import { OperatorError } from "../domain/errors.js";
import { errorCode, log } from "../log.js";
import { BRAND_NAMES, getBrandOAuth, isBrand } from "./brands.js";
import { parseEncryptionKey } from "./crypto.js";
import { OAuthError, type Brand } from "./provider.js";

export interface ConnectDeps {
  config: Config;
  db: Db;
  /** Lê uma linha da entrada (o URL colado). */
  readLine: () => Promise<string>;
  write: (texto: string) => void;
  now?: () => Date;
}

function iguais(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

function parseRetorno(linha: string): URL {
  try {
    return new URL(linha.trim());
  } catch {
    throw new OperatorError(
      "O que colaste não é um URL completo. Copia o endereço inteiro da barra do navegador, depois de autorizar.",
    );
  }
}

export async function runOAuthConnect(brand: Brand, deps: ConnectDeps): Promise<void> {
  const nome = BRAND_NAMES[brand];
  const redirect =
    brand === "whoop" ? deps.config.WHOOP_REDIRECT_URI : deps.config.OURA_REDIRECT_URI;
  const oauth = getBrandOAuth(deps.config, brand, deps.now);
  if (redirect === undefined) {
    throw new OperatorError(
      `Falta a variável ${brand === "whoop" ? "WHOOP" : "OURA"}_REDIRECT_URI (igual ao registado na app da ${nome}).`,
    );
  }
  const key = parseEncryptionKey(deps.config.TOKEN_ENCRYPTION_KEY);

  const state = randomBytes(18).toString("base64url");
  const verifier = oauth.usesPkce ? randomBytes(48).toString("base64url") : undefined;
  const challenge = verifier
    ? createHash("sha256").update(verifier).digest("base64url")
    : undefined;

  deps.write(
    `Ligar a ${nome}.\n\n` +
      `1. Abre este endereço no navegador e autoriza o acesso:\n\n${oauth.authorizationUrl({
        state,
        ...(challenge ? { codeChallenge: challenge } : {}),
      })}\n\n` +
      `2. No fim, o navegador vai para um endereço que começa por ${redirect}. A página pode dar erro; não faz mal.\n` +
      `   Copia o endereço completo da barra do navegador e cola-o aqui.\n\nURL de retorno: `,
  );
  const url = parseRetorno(await deps.readLine());
  if (url.searchParams.get("error") !== null) {
    throw new OperatorError(`A ${nome} não autorizou o acesso. Corre o comando outra vez.`);
  }
  const recebido = url.searchParams.get("state");
  if (recebido === null || !iguais(recebido, state)) {
    throw new OperatorError(
      "O endereço não corresponde a este pedido (state diferente). Corre o comando outra vez e usa o endereço novo.",
    );
  }
  const code = url.searchParams.get("code");
  if (code === null || code.length === 0) {
    throw new OperatorError(
      "O endereço não traz o código de autorização. Corre o comando outra vez.",
    );
  }

  let tokens;
  try {
    tokens = await oauth.exchangeCode(code, verifier);
  } catch (e) {
    if (e instanceof OAuthError) {
      log.warn("oauth.exchange_failed", { error_code: e.code });
      throw new OperatorError(
        e.code === "unavailable"
          ? `Não foi possível falar com a ${nome}. Tenta outra vez dentro de instantes.`
          : `A ${nome} recusou o código. O código só serve uma vez: corre o comando outra vez.`,
      );
    }
    throw e;
  }
  if (tokens.refreshToken === null) {
    throw new OperatorError(
      brand === "whoop"
        ? "A Whoop não devolveu o refresh token. Confirma que o scope offline está na app."
        : "A Oura não devolveu o refresh token.",
    );
  }
  await saveConnection(
    deps.db,
    { channel: "operator", ...(deps.now ? { now: deps.now() } : {}) },
    key,
    brand,
    { ...tokens, refreshToken: tokens.refreshToken },
    oauth.scopes,
  );
  log.info("oauth.connected");
  deps.write(`\nLigação à ${nome} guardada.\n`);
}

async function main(): Promise<void> {
  const brand = process.argv[2];
  if (!isBrand(brand)) throw new OperatorError("Uso: oauth:connect <whoop|oura>");
  const config = loadConfig();
  const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: false });
  try {
    await runOAuthConnect(brand, {
      config,
      db: createDb(getPool(config)),
      readLine: () => rl.question(""),
      write: (t) => void process.stdout.write(t),
    });
  } finally {
    rl.close();
    await closePool();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((erro: unknown) => {
    // Só mensagens nossas; de resto, um código estável (nunca a mensagem do erro).
    process.stderr.write(
      `${erro instanceof OperatorError ? erro.message : "Erro inesperado. Corre o comando outra vez."}\n`,
    );
    if (!(erro instanceof OperatorError))
      log.error("oauth.cli_failed", { error_code: errorCode(erro) });
    process.exitCode = 1;
  });
}
