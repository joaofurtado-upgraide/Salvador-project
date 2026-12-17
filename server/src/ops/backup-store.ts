// Bucket dos backups: interface pequena, driver S3 (cliente partilhado com os originais) e memória (testes).
import { createReadStream } from "node:fs";
import { readFile } from "node:fs/promises";
import { Readable } from "node:stream";
import {
  DeleteObjectsCommand,
  GetObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  type S3Client,
} from "@aws-sdk/client-s3";
import { createS3Client, type S3ClientOptions } from "../store/s3-client.js";
import { BackupError } from "./errors.js";

export interface BackupStore {
  /** Envia um ficheiro (em streaming) para a chave; sobrepõe o que lá estiver. */
  putFile(key: string, path: string, sizeBytes: number): Promise<void>;
  /** Abre a chave em streaming; `backup_not_found` se não existir. */
  getStream(key: string): Promise<Readable>;
  list(prefix: string): Promise<string[]>;
  delete(keys: string[]): Promise<void>;
}

export interface S3BackupStoreOptions extends S3ClientOptions {
  bucket: string;
}

function naoEncontrado(erro: unknown): boolean {
  const e = erro as { name?: string; $metadata?: { httpStatusCode?: number } };
  return e.name === "NoSuchKey" || e.name === "NotFound" || e.$metadata?.httpStatusCode === 404;
}

export class S3BackupStore implements BackupStore {
  private readonly client: S3Client;
  private readonly bucket: string;
  constructor(options: S3BackupStoreOptions) {
    this.bucket = options.bucket;
    this.client = createS3Client(options);
  }

  async putFile(key: string, path: string, sizeBytes: number): Promise<void> {
    try {
      await this.client.send(
        new PutObjectCommand({
          Bucket: this.bucket,
          Key: key,
          Body: createReadStream(path),
          ContentLength: sizeBytes,
          ContentType: "application/octet-stream",
        }),
      );
    } catch (erro) {
      throw new BackupError("backup_upload_failed", "O bucket de backups recusou o envio.", {
        cause: erro,
      });
    }
  }

  async getStream(key: string): Promise<Readable> {
    try {
      const r = await this.client.send(new GetObjectCommand({ Bucket: this.bucket, Key: key }));
      return r.Body as Readable;
    } catch (erro) {
      if (naoEncontrado(erro)) throw new BackupError("backup_not_found", "Backup não encontrado.");
      throw new BackupError("backup_store_failed", "O bucket de backups recusou o pedido.", {
        cause: erro,
      });
    }
  }

  async list(prefix: string): Promise<string[]> {
    try {
      const chaves: string[] = [];
      let token: string | undefined;
      do {
        const r = await this.client.send(
          new ListObjectsV2Command({
            Bucket: this.bucket,
            Prefix: prefix,
            ...(token ? { ContinuationToken: token } : {}),
          }),
        );
        for (const o of r.Contents ?? []) if (o.Key) chaves.push(o.Key);
        token = r.IsTruncated ? r.NextContinuationToken : undefined;
      } while (token);
      return chaves;
    } catch (erro) {
      throw new BackupError("backup_store_failed", "O bucket de backups recusou o pedido.", {
        cause: erro,
      });
    }
  }

  async delete(keys: string[]): Promise<void> {
    try {
      for (let i = 0; i < keys.length; i += 1000) {
        const r = await this.client.send(
          new DeleteObjectsCommand({
            Bucket: this.bucket,
            Delete: { Objects: keys.slice(i, i + 1000).map((Key) => ({ Key })), Quiet: true },
          }),
        );
        if (r.Errors && r.Errors.length > 0) throw new Error("delete");
      }
    } catch (erro) {
      throw new BackupError("backup_store_failed", "O bucket de backups recusou o pedido.", {
        cause: erro,
      });
    }
  }

  close(): void {
    this.client.destroy();
  }
}

/** Implementação em memória da mesma interface (testes, sem rede). */
export class MemoryBackupStore implements BackupStore {
  readonly objects = new Map<string, Buffer>();
  async putFile(key: string, path: string): Promise<void> {
    this.objects.set(key, await readFile(path));
  }
  async getStream(key: string): Promise<Readable> {
    const o = this.objects.get(key);
    if (!o) throw new BackupError("backup_not_found", "Backup não encontrado.");
    return Readable.from([o]);
  }
  async list(prefix: string): Promise<string[]> {
    return [...this.objects.keys()].filter((k) => k.startsWith(prefix)).sort();
  }
  async delete(keys: string[]): Promise<void> {
    for (const k of keys) this.objects.delete(k);
  }
}
