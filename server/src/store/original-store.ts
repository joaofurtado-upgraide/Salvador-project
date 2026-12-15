// Interface dos originais (PDF de análises, fotografias): o resto do servidor não sabe onde ficam.
// O original é imutável e identifica-se pelo SHA-256 dos bytes tal como chegaram.
import { createHash } from "node:crypto";

export interface PutInput {
  /** SHA-256 (hex minúsculo) dos bytes; o driver confirma-o. */
  sha256: string;
  bytes: Uint8Array;
  mimeType: string;
  /** Ano (AAAA) da pasta de destino. */
  year: number;
  /** Metadados de apoio (por exemplo `hh_document_id`); o driver `drive` junta-lhes `hh_sha256`. */
  appProperties?: Record<string, string>;
}

export interface PutResult {
  key: string;
  driveFileId?: string;
  driveRevisionId?: string;
  webViewLink?: string;
}

export interface StatResult {
  sizeBytes: number;
  sha256?: string;
}

export interface StoreLink {
  url: string;
  expiresAt?: Date;
}

export interface OriginalStore {
  /** Qual é o driver (gravado em arquivo.document.storage_driver). */
  readonly driver: "drive" | "s3" | "memory";
  /** Idempotente por hash: bytes já guardados devolvem a mesma chave, sem duplicar. */
  put(input: PutInput): Promise<PutResult>;
  get(key: string): Promise<Uint8Array>;
  stat(key: string): Promise<StatResult | null>;
  link(key: string): Promise<StoreLink>;
  findBySha256(sha256: string): Promise<string | null>;
}

export type StoreErrorCode =
  | "store_checksum_mismatch"
  | "store_sha256_mismatch"
  | "store_not_found"
  | "store_request_failed"
  | "store_timeout"
  | "store_auth_failed"
  | "store_too_large"
  | "store_invalid_input";

/** Erro do armazenamento: `code` estável, mensagem sem nomes nem conteúdos de ficheiros. */
export class StoreError extends Error {
  readonly code: StoreErrorCode;
  constructor(code: StoreErrorCode, message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "StoreError";
    this.code = code;
  }
}

const SHA256_HEX = /^[0-9a-f]{64}$/;
// Tipo/subtipo MIME simples: sem espaços, parâmetros nem quebras de linha (evita injeção em cabeçalhos).
const MIME = /^[A-Za-z0-9][A-Za-z0-9!#$&^_.+-]{0,126}\/[A-Za-z0-9][A-Za-z0-9!#$&^_.+-]{0,126}$/;

/** Tamanho máximo de um original: 25 MB (PDF de análises e fotografias de telemóvel). */
export const MAX_ORIGINAL_BYTES = 25 * 1024 * 1024;

export function sha256Hex(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

/** Valida a entrada de `put`: hash bem formado, igual ao dos bytes, ano plausível. */
export function assertPutInput(input: PutInput): void {
  if (!SHA256_HEX.test(input.sha256)) {
    throw new StoreError(
      "store_invalid_input",
      "O SHA-256 tem de ser hex minúsculo (64 caracteres).",
    );
  }
  if (!Number.isInteger(input.year) || input.year < 1900 || input.year > 2200) {
    throw new StoreError("store_invalid_input", "Ano inválido.");
  }
  if (!MIME.test(input.mimeType)) {
    throw new StoreError("store_invalid_input", "Tipo MIME inválido.");
  }
  if (input.bytes.byteLength > MAX_ORIGINAL_BYTES) {
    throw new StoreError("store_too_large", "O original excede o tamanho máximo de 25 MB.");
  }
  if (sha256Hex(input.bytes) !== input.sha256) {
    throw new StoreError("store_sha256_mismatch", "O SHA-256 indicado não corresponde aos bytes.");
  }
}

export function assertSha256(sha256: string): void {
  if (!SHA256_HEX.test(sha256)) {
    throw new StoreError(
      "store_invalid_input",
      "O SHA-256 tem de ser hex minúsculo (64 caracteres).",
    );
  }
}
