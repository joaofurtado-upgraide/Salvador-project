// Cliente S3 partilhado: o dos originais (driver `s3`) e o dos backups usam a mesma configuração.
import { S3Client } from "@aws-sdk/client-s3";

export interface S3ClientOptions {
  endpoint: string;
  region: string;
  accessKeyId: string;
  secretAccessKey: string;
}

export function createS3Client(options: S3ClientOptions): S3Client {
  return new S3Client({
    endpoint: options.endpoint,
    region: options.region,
    // Railway e MinIO usam endereços por caminho, não por subdomínio do bucket.
    forcePathStyle: true,
    // Fornecedores compatíveis com S3 (Railway, MinIO) nem sempre aceitam os checksums por omissão do SDK.
    requestChecksumCalculation: "WHEN_REQUIRED",
    responseChecksumValidation: "WHEN_REQUIRED",
    credentials: { accessKeyId: options.accessKeyId, secretAccessKey: options.secretAccessKey },
  });
}
