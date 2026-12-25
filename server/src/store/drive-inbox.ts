// Pasta `Entrada` do Drive partilhado: o cliente do `changes.list` e das operações sobre a pasta.
// Reutiliza o cliente HTTP (autenticação, tempos limite, repetições) do driver `drive`.
// Nenhuma mensagem de erro leva nomes de ficheiros: o nome original é dado de saúde.
import { FOLDER_MIME, DriveClient, esc, failed, type DriveStoreOptions } from "./drive.js";
import { StoreError } from "./original-store.js";

export const INBOX_FOLDER = "Entrada";
const FILE_FIELDS =
  "id,name,mimeType,size,sha256Checksum,headRevisionId,parents,trashed,appProperties";
const PAGE_SIZE = 100;

export interface InboxFile {
  id: string;
  name?: string;
  mimeType?: string;
  sizeBytes?: number;
  sha256?: string;
  revision?: string;
  parents: string[];
  trashed: boolean;
  appProperties: Record<string, string>;
}

export interface DriveChange {
  fileId: string;
  removed: boolean;
  file?: InboxFile;
}

interface RawFile {
  id: string;
  name?: string;
  mimeType?: string;
  size?: string;
  sha256Checksum?: string;
  headRevisionId?: string;
  parents?: string[];
  trashed?: boolean;
  appProperties?: Record<string, string>;
}

function toInboxFile(f: RawFile): InboxFile {
  return {
    id: f.id,
    ...(f.name !== undefined ? { name: f.name } : {}),
    ...(f.mimeType !== undefined ? { mimeType: f.mimeType } : {}),
    ...(f.size !== undefined ? { sizeBytes: Number(f.size) } : {}),
    ...(f.sha256Checksum ? { sha256: f.sha256Checksum.toLowerCase() } : {}),
    ...(f.headRevisionId ? { revision: f.headRevisionId } : {}),
    parents: f.parents ?? [],
    trashed: f.trashed === true,
    appProperties: f.appProperties ?? {},
  };
}

/** Impressão do conteúdo: o SHA-256 do Drive ou, sem ele, a revisão. Só muda quando o conteúdo muda. */
export const fingerprintOf = (f: Pick<InboxFile, "sha256" | "revision">): string | null =>
  f.sha256 ?? f.revision ?? null;

/** Ficheiros nativos do Google (Docs, Sheets...) não têm bytes para guardar. */
export const isGoogleNative = (f: Pick<InboxFile, "mimeType">): boolean =>
  f.mimeType?.startsWith("application/vnd.google-apps.") === true;

export const isFolder = (f: Pick<InboxFile, "mimeType">): boolean => f.mimeType === FOLDER_MIME;

/** 400 do Drive por token de página inválido (`invalid` / `invalidPageToken`): tratado como caducado. */
async function invalidToken(res: Response): Promise<boolean> {
  if (res.status !== 400) return false;
  try {
    const body = (await res.clone().json()) as {
      error?: { errors?: { reason?: string }[]; status?: string };
    };
    const reasons = (body.error?.errors ?? []).map((e) => e.reason);
    return reasons.includes("invalidPageToken") || reasons.includes("invalid");
  } catch {
    return false;
  }
}

export class DriveInbox {
  private readonly client: DriveClient;

  constructor(options: DriveStoreOptions) {
    this.client = new DriveClient(options);
  }

  /** A pasta `Entrada` na raiz do Drive partilhado: encontra-se, ou cria-se se não existir. */
  ensureFolder(): Promise<string> {
    return this.client.ensureFolder(INBOX_FOLDER, this.client.drive);
  }

  /** Token a partir do qual o `changes.list` devolve só o que mudar daqui para a frente. */
  async startPageToken(): Promise<string> {
    const params = new URLSearchParams({
      driveId: this.client.drive,
      supportsAllDrives: "true",
    });
    const r = await this.client.json<{ startPageToken?: string }>(
      "GET",
      `${this.client.api}/changes/startPageToken?${params.toString()}`,
      undefined,
      this.client.metadataTimeout,
    );
    if (!r.startPageToken) throw failed(null);
    return r.startPageToken;
  }

  /**
   * Todas as alterações desde `pageToken` (segue as páginas) e o token para a vez seguinte.
   * Um token caducado ou desconhecido dá `store_not_found`: quem chama recomeça do zero.
   */
  async listChanges(pageToken: string): Promise<{ changes: DriveChange[]; nextToken: string }> {
    const changes: DriveChange[] = [];
    let token = pageToken;
    for (;;) {
      const params = new URLSearchParams({
        pageToken: token,
        driveId: this.client.drive,
        includeItemsFromAllDrives: "true",
        supportsAllDrives: "true",
        pageSize: String(PAGE_SIZE),
        fields: `nextPageToken,newStartPageToken,changes(fileId,removed,file(${FILE_FIELDS}))`,
      });
      const res = await this.client.request(
        "GET",
        `${this.client.api}/changes?${params.toString()}`,
        undefined,
        this.client.metadataTimeout,
      );
      if (res.status === 404 || res.status === 410 || (await invalidToken(res))) {
        throw new StoreError("store_not_found", "O token de alterações do Drive caducou.");
      }
      if (!res.ok) throw failed(res.status);
      const r = (await res.json()) as {
        changes?: { fileId: string; removed?: boolean; file?: RawFile }[];
        nextPageToken?: string;
        newStartPageToken?: string;
      };
      for (const c of r.changes ?? []) {
        changes.push({
          fileId: c.fileId,
          removed: c.removed === true,
          ...(c.file ? { file: toInboxFile(c.file) } : {}),
        });
      }
      if (r.nextPageToken) {
        token = r.nextPageToken;
        continue;
      }
      if (!r.newStartPageToken) throw failed(null);
      return { changes, nextToken: r.newStartPageToken };
    }
  }

  /** Ficheiros (não pastas) que estão agora na pasta, fora do lixo. Serve o arranque e a recuperação. */
  async listFolder(folderId: string): Promise<InboxFile[]> {
    const out: InboxFile[] = [];
    let pageToken: string | undefined;
    do {
      const params = new URLSearchParams({
        q: `trashed = false and mimeType != '${FOLDER_MIME}' and '${esc(folderId)}' in parents`,
        corpora: "drive",
        driveId: this.client.drive,
        includeItemsFromAllDrives: "true",
        supportsAllDrives: "true",
        orderBy: "createdTime",
        pageSize: String(PAGE_SIZE),
        fields: `nextPageToken,files(${FILE_FIELDS})`,
        ...(pageToken ? { pageToken } : {}),
      });
      const r = await this.client.json<{ files?: RawFile[]; nextPageToken?: string }>(
        "GET",
        `${this.client.api}/files?${params.toString()}`,
        undefined,
        this.client.metadataTimeout,
      );
      for (const f of r.files ?? []) out.push(toInboxFile(f));
      pageToken = r.nextPageToken;
    } while (pageToken);
    return out;
  }

  /** Metadados de um ficheiro; `null` se já não existe. */
  async getFile(id: string): Promise<InboxFile | null> {
    const res = await this.client.request(
      "GET",
      `${this.client.api}/files/${encodeURIComponent(id)}?supportsAllDrives=true&fields=${FILE_FIELDS}`,
      undefined,
      this.client.metadataTimeout,
    );
    if (res.status === 404) return null;
    if (!res.ok) throw failed(res.status);
    return toInboxFile((await res.json()) as RawFile);
  }

  async download(id: string): Promise<Uint8Array<ArrayBuffer>> {
    const res = await this.client.request(
      "GET",
      `${this.client.api}/files/${encodeURIComponent(id)}?alt=media&supportsAllDrives=true`,
      undefined,
      this.client.uploadTimeout,
    );
    if (res.status === 404) throw new StoreError("store_not_found", "Ficheiro não encontrado.");
    if (!res.ok) throw failed(res.status);
    return new Uint8Array(await res.arrayBuffer());
  }

  /** Manda para o lixo do Drive (recuperável durante 30 dias): é como um ficheiro sai da `Entrada`. */
  trash(id: string): Promise<void> {
    return this.setTrashed(id, true);
  }

  /** Repõe um original que alguém mandou para o lixo. */
  restore(id: string): Promise<void> {
    return this.setTrashed(id, false);
  }

  private async setTrashed(id: string, trashed: boolean): Promise<void> {
    const res = await this.client.request(
      "PATCH",
      `${this.client.api}/files/${encodeURIComponent(id)}?supportsAllDrives=true&fields=id`,
      { body: Buffer.from(JSON.stringify({ trashed })), contentType: "application/json" },
      this.client.metadataTimeout,
    );
    if (res.status === 404) throw new StoreError("store_not_found", "Ficheiro não encontrado.");
    if (!res.ok) throw failed(res.status);
  }
}
