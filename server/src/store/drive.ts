// Driver `drive`: Drive partilhado do Workspace, acedido por conta de serviço.
// Nunca apaga. O nome do ficheiro no Drive é o SHA-256 (o nome original é dado de saúde).
import { JWT } from "google-auth-library";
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

export const DRIVE_SCOPE = "https://www.googleapis.com/auth/drive";
export const FOLDER_MIME = "application/vnd.google-apps.folder";
const ROOT_FOLDER = "Originais";
const FIELDS = "id,size,sha256Checksum,headRevisionId,webViewLink";
/** Acima deste tamanho o upload é retomável; até lá (inclusive) é multipart. */
export const RESUMABLE_THRESHOLD = 5 * 1024 * 1024;
const DEFAULT_METADATA_TIMEOUT_MS = 15_000;
const DEFAULT_UPLOAD_TIMEOUT_MS = 60_000;
const RETRY_BACKOFF_MS = 300;

export interface DriveStoreOptions {
  sharedDriveId: string;
  getAccessToken: () => Promise<string>;
  apiBase?: string;
  uploadBase?: string;
  /** Tempo máximo de pedidos de metadados/listagens (ms). Omissão: 15 s. */
  metadataTimeoutMs?: number;
  /** Tempo máximo de uploads e downloads (ms). Omissão: 60 s. */
  uploadTimeoutMs?: number;
}

export interface DriveFile {
  id: string;
  name?: string;
  mimeType?: string;
  parents?: string[];
  trashed?: boolean;
  appProperties?: Record<string, string>;
  size?: string;
  sha256Checksum?: string;
  headRevisionId?: string;
  webViewLink?: string;
}

export const esc = (s: string) => s.replace(/\\/g, "\\\\").replace(/'/g, "\\'");

// Nunca se anexa o erro original (Gaxios/fetch) como `cause`: pode trazer URLs, cabeçalhos e tokens.
export function failed(status: number | null): StoreError {
  return new StoreError(
    "store_request_failed",
    status === null ? "Falha de rede ao falar com o Drive." : `O Drive respondeu ${status}.`,
  );
}

/** Token de acesso por conta de serviço (JWT). `subject` ativa a delegação ao nível do domínio. */
export function driveTokenProvider(
  serviceAccountJson: string,
  subject?: string,
): () => Promise<string> {
  const creds = parseServiceAccount(serviceAccountJson);
  const jwt = new JWT({
    email: creds.client_email,
    key: creds.private_key,
    scopes: [DRIVE_SCOPE],
    ...(subject ? { subject } : {}),
  });
  return async () => {
    try {
      const t = await jwt.getAccessToken();
      if (t.token) return t.token;
    } catch {
      // cai no erro abaixo, sem anexar o erro de origem
    }
    throw new StoreError("store_auth_failed", "Não foi possível obter o token do Drive.");
  };
}

/** Aceita o JSON da conta de serviço em claro ou em base64. Nunca inclui o conteúdo no erro. */
export function parseServiceAccount(raw: string): { client_email: string; private_key: string } {
  const texto = raw.trim().startsWith("{") ? raw : Buffer.from(raw, "base64").toString("utf8");
  try {
    const o = JSON.parse(texto) as { client_email?: unknown; private_key?: unknown };
    if (typeof o.client_email === "string" && typeof o.private_key === "string") {
      return { client_email: o.client_email, private_key: o.private_key };
    }
  } catch {
    // cai no erro abaixo
  }
  throw new StoreError("store_invalid_input", "GOOGLE_SERVICE_ACCOUNT_JSON inválido.");
}

export interface Body {
  body: Buffer;
  contentType: string;
}

/** Cliente HTTP do Drive v3 (autenticação, tempos limite, repetições, pastas); partilhado pelo driver e pela `Entrada`. */
export class DriveClient {
  readonly drive: string;
  readonly api: string;
  readonly upload: string;
  readonly token: () => Promise<string>;
  readonly metadataTimeout: number;
  readonly uploadTimeout: number;

  constructor(options: DriveStoreOptions) {
    this.drive = options.sharedDriveId;
    this.api = options.apiBase ?? "https://www.googleapis.com/drive/v3";
    this.upload = options.uploadBase ?? "https://www.googleapis.com/upload/drive/v3";
    this.token = options.getAccessToken;
    this.metadataTimeout = options.metadataTimeoutMs ?? DEFAULT_METADATA_TIMEOUT_MS;
    this.uploadTimeout = options.uploadTimeoutMs ?? DEFAULT_UPLOAD_TIMEOUT_MS;
  }

  async ensureFolder(name: string, parent: string): Promise<string> {
    const q = `name = '${esc(name)}' and mimeType = '${FOLDER_MIME}' and '${esc(parent)}' in parents and trashed = false`;
    // Ordenado por criação: se alguma corrida deixou duplicados, todos escolhem o mais antigo.
    const found = await this.list(q, "files(id)");
    if (found[0]) return found[0].id;
    const created = await this.json<DriveFile>(
      "POST",
      `${this.api}/files?supportsAllDrives=true&fields=id`,
      {
        body: Buffer.from(JSON.stringify({ name, mimeType: FOLDER_MIME, parents: [parent] })),
        contentType: "application/json",
      },
      this.metadataTimeout,
    );
    return created.id;
  }

  async list(q: string, fields: string): Promise<DriveFile[]> {
    const params = new URLSearchParams({
      q,
      corpora: "drive",
      driveId: this.drive,
      includeItemsFromAllDrives: "true",
      supportsAllDrives: "true",
      orderBy: "createdTime",
      fields,
      pageSize: "10",
    });
    const r = await this.json<{ files?: DriveFile[] }>(
      "GET",
      `${this.api}/files?${params.toString()}`,
      undefined,
      this.metadataTimeout,
    );
    return r.files ?? [];
  }

  async json<T>(
    method: string,
    url: string,
    body: Body | undefined,
    timeoutMs: number,
  ): Promise<T> {
    const res = await this.request(method, url, body, timeoutMs);
    if (!res.ok) throw failed(res.status);
    return (await res.json()) as T;
  }

  /** Pedidos GET têm uma repetição, com espera, em 429/5xx e em falhas de rede/tempo. */
  async request(
    method: string,
    url: string,
    body: Body | undefined,
    timeoutMs: number,
    extraHeaders: Record<string, string> = {},
  ): Promise<Response> {
    const attempts = method === "GET" ? 2 : 1;
    for (let attempt = 1; ; attempt++) {
      let res: Response | undefined;
      let error: StoreError | undefined;
      try {
        const headers: Record<string, string> = {
          Authorization: `Bearer ${await this.token()}`,
          ...extraHeaders,
        };
        if (body) headers["Content-Type"] = body.contentType;
        res = await fetch(url, {
          method,
          headers,
          signal: AbortSignal.timeout(timeoutMs),
          ...(body ? { body: body.body } : {}),
        });
      } catch (erro) {
        if (erro instanceof StoreError) throw erro;
        const name = (erro as { name?: string }).name;
        error =
          name === "TimeoutError" || name === "AbortError"
            ? new StoreError("store_timeout", "O Drive não respondeu a tempo.")
            : failed(null);
      }
      const retryable = error !== undefined || res!.status === 429 || res!.status >= 500;
      if (!retryable || attempt >= attempts) {
        if (error) throw error;
        return res!;
      }
      await new Promise((r) => setTimeout(r, RETRY_BACKOFF_MS * attempt));
    }
  }
}

export class DriveOriginalStore implements OriginalStore {
  readonly driver = "drive" as const;
  private readonly client: DriveClient;
  // Serializa os `put` desta instância: evita pastas duplicadas por corrida.
  private queue: Promise<unknown> = Promise.resolve();

  constructor(options: DriveStoreOptions) {
    this.client = new DriveClient(options);
  }

  async put(input: PutInput): Promise<PutResult> {
    assertPutInput(input);
    const run = this.queue.then(() => this.putNow(input));
    this.queue = run.catch(() => undefined);
    return run;
  }

  private async putNow(input: PutInput): Promise<PutResult> {
    // Só um ficheiro com o checksum verificado conta como já guardado.
    const existing = await this.findVerified(input.sha256);
    if (existing) return this.result(existing.id, existing);
    const root = await this.client.ensureFolder(ROOT_FOLDER, this.client.drive);
    const year = await this.client.ensureFolder(String(input.year), root);

    const metadata = {
      name: input.sha256,
      parents: [year],
      mimeType: input.mimeType,
      appProperties: { ...input.appProperties, hh_sha256: input.sha256 },
    };
    const created =
      input.bytes.byteLength > RESUMABLE_THRESHOLD
        ? await this.uploadResumable(input, metadata)
        : await this.uploadMultipart(input, metadata);
    if (created.sha256Checksum?.toLowerCase() !== input.sha256) {
      throw new StoreError(
        "store_checksum_mismatch",
        "O checksum devolvido pelo Drive não corresponde ao SHA-256 calculado.",
      );
    }
    return this.result(created.id, created);
  }

  private async uploadMultipart(input: PutInput, metadata: object): Promise<DriveFile> {
    const boundary = `hh${input.sha256.slice(0, 24)}`;
    const body = Buffer.concat([
      Buffer.from(
        `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(metadata)}\r\n` +
          `--${boundary}\r\nContent-Type: ${input.mimeType}\r\n\r\n`,
      ),
      Buffer.from(input.bytes),
      Buffer.from(`\r\n--${boundary}--`),
    ]);
    return this.client.json<DriveFile>(
      "POST",
      `${this.client.upload}/files?uploadType=multipart&supportsAllDrives=true&fields=${FIELDS}`,
      { body, contentType: `multipart/related; boundary=${boundary}` },
      this.client.uploadTimeout,
    );
  }

  /** Upload retomável: abre a sessão com os metadados e envia os bytes para o `Location`. */
  private async uploadResumable(input: PutInput, metadata: object): Promise<DriveFile> {
    const init = await this.client.request(
      "POST",
      `${this.client.upload}/files?uploadType=resumable&supportsAllDrives=true&fields=${FIELDS}`,
      {
        body: Buffer.from(JSON.stringify(metadata)),
        contentType: "application/json; charset=UTF-8",
      },
      this.client.metadataTimeout,
      {
        "X-Upload-Content-Type": input.mimeType,
        "X-Upload-Content-Length": String(input.bytes.byteLength),
      },
    );
    if (!init.ok) throw failed(init.status);
    const session = init.headers.get("location");
    if (!session) throw failed(null);
    const res = await this.client.request(
      "PUT",
      session,
      { body: Buffer.from(input.bytes), contentType: input.mimeType },
      this.client.uploadTimeout,
    );
    if (!res.ok) throw failed(res.status);
    return (await res.json()) as DriveFile;
  }

  async get(key: string): Promise<Uint8Array> {
    const res = await this.client.request(
      "GET",
      `${this.client.api}/files/${encodeURIComponent(key)}?alt=media&supportsAllDrives=true`,
      undefined,
      this.client.uploadTimeout,
    );
    if (res.status === 404) throw new StoreError("store_not_found", "Original não encontrado.");
    if (!res.ok) throw failed(res.status);
    return new Uint8Array(await res.arrayBuffer());
  }

  async stat(key: string): Promise<StatResult | null> {
    const res = await this.client.request(
      "GET",
      `${this.client.api}/files/${encodeURIComponent(key)}?supportsAllDrives=true&fields=${FIELDS}`,
      undefined,
      this.client.metadataTimeout,
    );
    if (res.status === 404) return null;
    if (!res.ok) throw failed(res.status);
    const f = (await res.json()) as DriveFile;
    return {
      sizeBytes: Number(f.size ?? 0),
      ...(f.sha256Checksum ? { sha256: f.sha256Checksum.toLowerCase() } : {}),
    };
  }

  /** Sem chamar a API: o endereço de visualização deriva do id do ficheiro. */
  link(key: string): Promise<StoreLink> {
    return Promise.resolve({
      url: `https://drive.google.com/file/d/${encodeURIComponent(key)}/view`,
    });
  }

  async findBySha256(sha256: string): Promise<string | null> {
    return (await this.findVerified(sha256))?.id ?? null;
  }

  /** O ficheiro mais antigo com `hh_sha256` igual e `sha256Checksum` confirmado pelo Drive. */
  private async findVerified(sha256: string): Promise<DriveFile | null> {
    assertSha256(sha256);
    const q = `appProperties has { key='hh_sha256' and value='${sha256}' } and trashed = false`;
    const hits = await this.client.list(
      q,
      "files(id,size,sha256Checksum,headRevisionId,webViewLink)",
    );
    return hits.find((f) => f.sha256Checksum?.toLowerCase() === sha256) ?? null;
  }

  private result(key: string, f: DriveFile): PutResult {
    return {
      key,
      driveFileId: key,
      ...(f.headRevisionId ? { driveRevisionId: f.headRevisionId } : {}),
      webViewLink: f.webViewLink ?? `https://drive.google.com/file/d/${key}/view`,
    };
  }
}
