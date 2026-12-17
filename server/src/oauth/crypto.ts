// Encriptação dos tokens OAuth em repouso: AES-256-GCM com a chave de TOKEN_ENCRYPTION_KEY.
// Formato do valor guardado: versão (1 byte) | iv (12) | tag (16) | texto cifrado.
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { OperatorError } from "../domain/errors.js";

const VERSAO = 1;
const IV = 12;
const TAG = 16;
const BASE64_32_BYTES = /^[A-Za-z0-9+/]{43}=$/;

/** 32 bytes em base64 (44 caracteres). Gerar: `openssl rand -base64 32`. */
export function isValidEncryptionKey(valor: string): boolean {
  return BASE64_32_BYTES.test(valor);
}

export function parseEncryptionKey(valor: string | undefined): Buffer {
  if (valor === undefined || !isValidEncryptionKey(valor)) {
    throw new OperatorError(
      "Falta TOKEN_ENCRYPTION_KEY ou não tem 32 bytes em base64 (gerar com: openssl rand -base64 32).",
    );
  }
  return Buffer.from(valor, "base64");
}

export function encryptSecret(key: Buffer, texto: string): Buffer {
  const iv = randomBytes(IV);
  const cifra = createCipheriv("aes-256-gcm", key, iv);
  const cifrado = Buffer.concat([cifra.update(texto, "utf8"), cifra.final()]);
  return Buffer.concat([Buffer.from([VERSAO]), iv, cifra.getAuthTag(), cifrado]);
}

/** Lança `Error` genérico se o valor foi alterado ou a chave é outra (sem detalhes). */
export function decryptSecret(key: Buffer, blob: Buffer): string {
  if (blob.length < 1 + IV + TAG || blob[0] !== VERSAO) throw new Error("segredo ilegível");
  const iv = blob.subarray(1, 1 + IV);
  const tag = blob.subarray(1 + IV, 1 + IV + TAG);
  const decifra = createDecipheriv("aes-256-gcm", key, iv);
  decifra.setAuthTag(tag);
  try {
    return Buffer.concat([decifra.update(blob.subarray(1 + IV + TAG)), decifra.final()]).toString(
      "utf8",
    );
  } catch {
    throw new Error("segredo ilegível");
  }
}
