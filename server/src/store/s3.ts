// Driver `s3`: plano B e driver do staging (bucket do Railway, MinIO nos testes).
import {
  GetObjectCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import {
  assertPutInput,
  assertSha256,
  StoreError,
  type OriginalStore,
  type PutInput,
  type PutResult,
  type StatResult,
  type StoreLink,
} from "./original-store.js";

export interface S3StoreOptions {
  endpoint: string;
  bucket: string;
  region: string;
  accessKeyId: string;
  secretAccessKey: string;
}

const PREFIX = "originais/";
const LINK_SECONDS = 15 * 60;

function isNotFound(erro: unknown): boolean {
  const e = erro as { name?: string; $metadata?: { httpStatusCode?: number } };
  return e.name === "NotFound" || e.name === "NoSuchKey" || e.$metadata?.httpStatusCode === 404;
}

function failed(erro: unknown): StoreError {
  return new StoreError("store_request_failed", "O armazenamento S3 recusou o pedido.", {
    cause: erro,
  });
}

export class S3OriginalStore implements OriginalStore {
  readonly driver = "s3" as const;
  private readonly client: S3Client;
  private readonly bucket: string;

  constructor(options: S3StoreOptions) {
    this.bucket = options.bucket;
    this.client = new S3Client({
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

  async put(input: PutInput): Promise<PutResult> {
    assertPutInput(input);
    const key = `${PREFIX}${input.year}/${input.sha256}`;
    // Caminho rápido: mesma chave (mesmo ano) sem listar o bucket.
    if (await this.stat(key)) return { key };
    const existing = await this.findBySha256(input.sha256);
    if (existing) return { key: existing };
    try {
      await this.client.send(
        new PutObjectCommand({
          Bucket: this.bucket,
          Key: key,
          Body: input.bytes,
          ContentType: input.mimeType,
        }),
      );
    } catch (erro) {
      throw failed(erro);
    }
    return { key };
  }

  async get(key: string): Promise<Uint8Array> {
    try {
      const r = await this.client.send(new GetObjectCommand({ Bucket: this.bucket, Key: key }));
      return await r.Body!.transformToByteArray();
    } catch (erro) {
      if (isNotFound(erro)) throw new StoreError("store_not_found", "Original não encontrado.");
      throw failed(erro);
    }
  }

  async stat(key: string): Promise<StatResult | null> {
    try {
      const r = await this.client.send(new HeadObjectCommand({ Bucket: this.bucket, Key: key }));
      // O nome da chave termina no SHA-256 dos bytes (verificado no put).
      const sha = /\/([0-9a-f]{64})$/.exec(key)?.[1];
      return { sizeBytes: r.ContentLength ?? 0, ...(sha ? { sha256: sha } : {}) };
    } catch (erro) {
      if (isNotFound(erro)) return null;
      throw failed(erro);
    }
  }

  async link(key: string): Promise<StoreLink> {
    const expiresAt = new Date(Date.now() + LINK_SECONDS * 1000);
    try {
      const url = await getSignedUrl(
        this.client,
        new GetObjectCommand({ Bucket: this.bucket, Key: key }),
        { expiresIn: LINK_SECONDS },
      );
      return { url, expiresAt };
    } catch (erro) {
      throw failed(erro);
    }
  }

  async findBySha256(sha256: string): Promise<string | null> {
    assertSha256(sha256);
    try {
      // A chave leva o ano antes do hash; percorre `originais/` (volume pessoal, poucas centenas).
      let token: string | undefined;
      do {
        const r = await this.client.send(
          new ListObjectsV2Command({
            Bucket: this.bucket,
            Prefix: PREFIX,
            ...(token ? { ContinuationToken: token } : {}),
          }),
        );
        const hit = r.Contents?.find((o) => o.Key?.endsWith(`/${sha256}`));
        if (hit?.Key) return hit.Key;
        token = r.IsTruncated ? r.NextContinuationToken : undefined;
      } while (token);
      return null;
    } catch (erro) {
      throw failed(erro);
    }
  }
}
