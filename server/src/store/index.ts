// Fábrica do OriginalStore a partir da configuração, e verificação de arranque (fail-closed).
import type { Config } from "../config.js";
import { OperatorError } from "../domain/errors.js";
import { DriveInbox } from "./drive-inbox.js";
import { DriveOriginalStore, driveTokenProvider, parseServiceAccount } from "./drive.js";
import { MemoryOriginalStore } from "./memory.js";
import type { OriginalStore } from "./original-store.js";
import { S3OriginalStore } from "./s3.js";

export type { OriginalStore } from "./original-store.js";
export { StoreError } from "./original-store.js";

const S3_VARS = [
  "S3_ENDPOINT",
  "S3_BUCKET",
  "S3_REGION",
  "S3_ACCESS_KEY_ID",
  "S3_SECRET_ACCESS_KEY",
] as const;
const DRIVE_VARS = ["GOOGLE_SERVICE_ACCOUNT_JSON", "DRIVE_SHARED_DRIVE_ID"] as const;

const exigeLojaReal = (c: Config) => c.NODE_ENV === "staging" || c.NODE_ENV === "production";

/** Recusa configuração em falta ou incoerente, a nomear as variáveis, nunca os valores. */
export function assertStoreConfig(config: Config): void {
  const driver = config.ORIGINAL_STORE;
  if (driver === undefined) {
    if (exigeLojaReal(config)) {
      throw new OperatorError(
        "Falta a variável de ambiente ORIGINAL_STORE (drive ou s3; obrigatória em staging e production).",
      );
    }
    return;
  }
  if (driver === "memory") {
    if (exigeLojaReal(config)) {
      throw new OperatorError(
        "ORIGINAL_STORE=memory só é permitido em development e test (em staging e production use drive ou s3).",
      );
    }
    return;
  }
  const vars = driver === "drive" ? DRIVE_VARS : S3_VARS;
  const faltam = vars.filter((v) => config[v] === undefined);
  if (faltam.length > 0) {
    throw new OperatorError(
      `Faltam variáveis de ambiente para ORIGINAL_STORE=${driver}: ${faltam.join(", ")}.`,
    );
  }
  if (driver === "drive") {
    try {
      parseServiceAccount(config.GOOGLE_SERVICE_ACCOUNT_JSON!);
    } catch {
      throw new OperatorError(
        "A variável GOOGLE_SERVICE_ACCOUNT_JSON não é o JSON (nem base64 do JSON) de uma conta de serviço.",
      );
    }
  }
}

export function createOriginalStore(config: Config): OriginalStore {
  assertStoreConfig(config);
  switch (config.ORIGINAL_STORE) {
    case "memory":
      return new MemoryOriginalStore();
    case "s3":
      return new S3OriginalStore({
        endpoint: config.S3_ENDPOINT!,
        bucket: config.S3_BUCKET!,
        region: config.S3_REGION!,
        accessKeyId: config.S3_ACCESS_KEY_ID!,
        secretAccessKey: config.S3_SECRET_ACCESS_KEY!,
      });
    case "drive":
      return new DriveOriginalStore({
        sharedDriveId: config.DRIVE_SHARED_DRIVE_ID!,
        getAccessToken: driveTokenProvider(
          config.GOOGLE_SERVICE_ACCOUNT_JSON!,
          config.DRIVE_IMPERSONATE,
        ),
      });
    case undefined:
      throw new OperatorError("Falta a variável de ambiente ORIGINAL_STORE (drive, s3 ou memory).");
  }
}

/** Cliente da pasta `Entrada`: só existe com `ORIGINAL_STORE=drive`; nos outros drivers devolve null. */
export function createDriveInbox(config: Config): DriveInbox | null {
  if (config.ORIGINAL_STORE !== "drive") return null;
  assertStoreConfig(config);
  return new DriveInbox({
    sharedDriveId: config.DRIVE_SHARED_DRIVE_ID!,
    getAccessToken: driveTokenProvider(
      config.GOOGLE_SERVICE_ACCOUNT_JSON!,
      config.DRIVE_IMPERSONATE,
    ),
  });
}
