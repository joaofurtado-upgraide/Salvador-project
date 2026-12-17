// Servidor HTTP falso que imita os endpoints do Drive v3 usados pelo driver `drive`.
// Verifica cabeçalho de autorização, supportsAllDrives e o corpo do upload multipart.
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { createHash, randomBytes } from "node:crypto";

export const FAKE_TOKEN = "token-ficticio";
export const FAKE_DRIVE_ID = "drive-ficticio";

interface FakeFile {
  id: string;
  name: string;
  mimeType: string;
  parents: string[];
  appProperties: Record<string, string>;
  bytes: Buffer;
  revision: string;
  corrupt?: boolean;
  trashed?: boolean;
}

/** Ficheiro acrescentado diretamente (por exemplo, na `Entrada`, como se o utilizador o tivesse posto lá). */
export interface FakeFileInput {
  name: string;
  parents: string[];
  bytes: Buffer;
  mimeType?: string;
  appProperties?: Record<string, string>;
}

export interface FakeDrive {
  url: string;
  files: Map<string, FakeFile>;
  requests: { method: string; path: string }[];
  /** Erros de verificação do pedido (vazio se o cliente cumpriu tudo). */
  violations: string[];
  /** Se verdadeiro, devolve um sha256Checksum errado nos uploads. */
  corruptChecksum: boolean;
  /** Responde com este estado aos próximos N pedidos (para testar repetições). */
  failNext: { count: number; status: number };
  /** Se verdadeiro, nunca responde (para testar o tempo limite). */
  hang: boolean;
  /** Valores de `q` já descodificados, por ordem. */
  queries: string[];
  /** Tipo de cada upload recebido, por ordem. */
  uploads: string[];
  /** Registo de alterações (changes.list): ids dos ficheiros criados ou alterados, por ordem. */
  changeLog: string[];
  /** Corpos dos PATCH a ficheiros (id e corpo), por ordem. */
  patches: { id: string; body: Record<string, unknown> }[];
  /** Se verdadeiro, changes.list responde 404 (token de página caducado). */
  expireTokens: boolean;
  /** Estado de changes.list com `expireTokens` (omissão 404; 400 devolve o motivo `invalidPageToken`). */
  expireStatus: number;
  /** Se definido, os PATCH a ficheiros respondem com este estado (ex.: 403 permanente). */
  patchStatus: number | null;
  /** Acrescenta um ficheiro e regista a alteração; devolve o id. */
  addFile: (input: FakeFileInput) => string;
  /** Marca/desmarca um ficheiro como estando no lixo e regista a alteração. */
  setTrashed: (id: string, trashed: boolean) => void;
  /** Pasta existente com este nome na raiz do Drive partilhado. */
  folderId: (name: string) => string | undefined;
  close: () => Promise<void>;
}

const FOLDER = "application/vnd.google-apps.folder";

async function readBody(req: IncomingMessage): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const c of req) chunks.push(c as Buffer);
  return Buffer.concat(chunks);
}

function json(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
}

/** Separa um corpo multipart/related em duas partes: metadados JSON e bytes. */
function parseMultipart(
  body: Buffer,
  contentType: string,
): { meta: unknown; media: Buffer } | null {
  const boundary = /boundary=("?)([^";]+)\1/.exec(contentType)?.[2];
  if (!boundary) return null;
  const delim = Buffer.from(`--${boundary}`);
  const parts: Buffer[] = [];
  let pos = body.indexOf(delim);
  while (pos !== -1) {
    const start = pos + delim.length;
    if (body.subarray(start, start + 2).toString() === "--") break;
    const next = body.indexOf(delim, start);
    if (next === -1) return null;
    // Remove o CRLF após o delimitador e o CRLF antes do seguinte.
    parts.push(body.subarray(start + 2, next - 2));
    pos = next;
  }
  if (parts.length !== 2) return null;
  const split = (p: Buffer) => {
    const i = p.indexOf("\r\n\r\n");
    return { headers: p.subarray(0, i).toString(), content: p.subarray(i + 4) };
  };
  const [a, b] = [split(parts[0]!), split(parts[1]!)];
  if (!/application\/json/i.test(a.headers)) return null;
  return { meta: JSON.parse(a.content.toString("utf8")), media: b.content };
}

export async function startFakeDrive(driveId: string = FAKE_DRIVE_ID): Promise<FakeDrive> {
  const sessions = new Map<string, Partial<FakeFile> & { mime: string }>();
  const changeLog: string[] = [];
  class LoggedFiles extends Map<string, FakeFile> {
    override set(key: string, value: FakeFile): this {
      super.set(key, value);
      changeLog.push(key);
      return this;
    }
  }
  const files = new LoggedFiles();
  const state: FakeDrive = {
    url: "",
    files,
    requests: [],
    violations: [],
    corruptChecksum: false,
    failNext: { count: 0, status: 503 },
    hang: false,
    queries: [],
    uploads: [],
    changeLog,
    patches: [],
    expireTokens: false,
    expireStatus: 404,
    patchStatus: null,
    addFile: (input) => {
      const f: FakeFile = {
        id: `f${randomBytes(6).toString("hex")}`,
        name: input.name,
        mimeType: input.mimeType ?? "application/pdf",
        parents: input.parents,
        appProperties: input.appProperties ?? {},
        bytes: input.bytes,
        revision: "r1",
      };
      files.set(f.id, f);
      return f.id;
    },
    setTrashed: (id, trashed) => {
      const f = files.get(id);
      if (!f) throw new Error("ficheiro inexistente");
      f.trashed = trashed;
      changeLog.push(id);
    },
    folderId: (name) =>
      [...files.values()].find(
        (f) => f.mimeType === FOLDER && f.name === name && f.parents.includes(driveId),
      )?.id,
    close: () =>
      new Promise((r) => {
        server.closeAllConnections();
        server.close(() => r());
      }),
  };

  const toResource = (f: FakeFile, fields: string | null) => {
    const checksum = f.corrupt
      ? "0".repeat(64)
      : createHash("sha256").update(f.bytes).digest("hex");
    const full: Record<string, unknown> = {
      id: f.id,
      name: f.name,
      mimeType: f.mimeType,
      size: String(f.bytes.length),
      sha256Checksum: checksum,
      headRevisionId: f.revision,
      webViewLink: `https://drive.google.com/file/d/${f.id}/view`,
      appProperties: f.appProperties,
      parents: f.parents,
      trashed: f.trashed === true,
    };
    if (!fields) return { id: f.id, name: f.name };
    const wanted = new Set(fields.replace(/files\((.*)\)/, "$1").split(","));
    return Object.fromEntries(Object.entries(full).filter(([k]) => wanted.has(k)));
  };

  const server: Server = createServer((req, res) => {
    void (async () => {
      const url = new URL(req.url ?? "/", "http://fake");
      const method = req.method ?? "GET";
      state.requests.push({ method, path: url.pathname });
      if (state.hang) return;
      if (state.failNext.count > 0) {
        state.failNext.count--;
        return json(res, state.failNext.status, { error: "falha simulada" });
      }
      if (req.headers.authorization !== `Bearer ${FAKE_TOKEN}`) {
        state.violations.push("sem Authorization correto");
        return json(res, 401, { error: "unauthorized" });
      }
      const sess = /^\/upload\/session\/([^/]+)$/.exec(url.pathname);
      if (method === "PUT" && sess) {
        const meta = sessions.get(sess[1]!);
        if (!meta) return json(res, 404, { error: "sessão" });
        const bytes = await readBody(req);
        const f: FakeFile = {
          id: `f${randomBytes(6).toString("hex")}`,
          name: meta.name ?? "",
          mimeType: meta.mimeType ?? "",
          parents: meta.parents ?? [],
          appProperties: meta.appProperties ?? {},
          bytes,
          revision: "r1",
          corrupt: state.corruptChecksum,
        };
        files.set(f.id, f);
        state.uploads.push("resumable");
        return json(res, 200, toResource(f, "id,size,sha256Checksum,headRevisionId,webViewLink"));
      }
      if (url.searchParams.get("supportsAllDrives") !== "true") {
        state.violations.push(`sem supportsAllDrives em ${method} ${url.pathname}`);
        return json(res, 400, { error: "supportsAllDrives" });
      }
      const body = await readBody(req);

      if (method === "GET" && url.pathname === "/drive/v3/files") {
        if (url.searchParams.get("includeItemsFromAllDrives") !== "true") {
          state.violations.push("lista sem includeItemsFromAllDrives");
        }
        if (
          url.searchParams.get("corpora") !== "drive" ||
          url.searchParams.get("driveId") !== driveId
        ) {
          state.violations.push("lista sem corpora=drive e driveId");
        }
        const q = url.searchParams.get("q") ?? "";
        state.queries.push(q);
        const unesc = (v: string) => v.replace(/\\(.)/g, "$1");
        const fields = url.searchParams.get("fields");
        const hits = [...files.values()].filter((f) => {
          const name = /name = '((?:[^'\\]|\\.)*)'/.exec(q)?.[1];
          if (name !== undefined && f.name !== unesc(name)) return false;
          const parent = /and '((?:[^'\\]|\\.)*)' in parents/.exec(q)?.[1];
          if (parent !== undefined && !f.parents.includes(unesc(parent))) return false;
          if (q.includes(`mimeType = '${FOLDER}'`) && f.mimeType !== FOLDER) return false;
          const prop = /appProperties has \{ key='([^']*)' and value='([^']*)' \}/.exec(q);
          if (prop && f.appProperties[prop[1]!] !== prop[2]) return false;
          if (q.includes("trashed = false") && f.trashed) return false;
          if (q.includes(`mimeType != '${FOLDER}'`) && f.mimeType === FOLDER) return false;
          const inParent = /'((?:[^'\\]|\\.)*)' in parents/.exec(q)?.[1];
          if (inParent !== undefined && !f.parents.includes(unesc(inParent))) return false;
          return true;
        });
        return json(res, 200, { files: hits.map((f) => toResource(f, fields)) });
      }

      if (method === "POST" && url.pathname === "/drive/v3/files") {
        const meta = JSON.parse(body.toString("utf8")) as Partial<FakeFile>;
        const f: FakeFile = {
          id: `f${randomBytes(6).toString("hex")}`,
          name: meta.name ?? "",
          mimeType: meta.mimeType ?? "",
          parents: meta.parents ?? [],
          appProperties: meta.appProperties ?? {},
          bytes: Buffer.alloc(0),
          revision: "1",
        };
        files.set(f.id, f);
        return json(res, 200, toResource(f, url.searchParams.get("fields")));
      }

      if (method === "POST" && url.pathname === "/upload/drive/v3/files") {
        const tipo = url.searchParams.get("uploadType");
        if (tipo === "resumable") {
          const meta = JSON.parse(body.toString("utf8")) as Partial<FakeFile>;
          if (!req.headers["x-upload-content-type"])
            state.violations.push("sem X-Upload-Content-Type");
          const id = randomBytes(6).toString("hex");
          sessions.set(id, { ...meta, mime: String(meta.mimeType) });
          res.writeHead(200, { location: `${state.url}/upload/session/${id}` });
          return void res.end();
        }
        if (tipo !== "multipart") {
          state.violations.push("uploadType não é multipart");
        }
        const parsed = parseMultipart(body, req.headers["content-type"] ?? "");
        if (!parsed) {
          state.violations.push("corpo multipart inválido");
          return json(res, 400, { error: "multipart" });
        }
        const meta = parsed.meta as Partial<FakeFile>;
        const f: FakeFile = {
          id: `f${randomBytes(6).toString("hex")}`,
          name: meta.name ?? "",
          mimeType: meta.mimeType ?? "",
          parents: meta.parents ?? [],
          appProperties: meta.appProperties ?? {},
          bytes: parsed.media,
          corrupt: state.corruptChecksum,
          revision: "r1",
        };
        state.uploads.push("multipart");
        files.set(f.id, f);
        return json(res, 200, toResource(f, url.searchParams.get("fields")));
      }

      if (method === "GET" && url.pathname === "/drive/v3/changes/startPageToken") {
        if (url.searchParams.get("driveId") !== driveId) state.violations.push("token sem driveId");
        return json(res, 200, { startPageToken: String(changeLog.length) });
      }
      if (method === "GET" && url.pathname === "/drive/v3/changes") {
        if (state.expireTokens) {
          return json(res, state.expireStatus, {
            error: { code: state.expireStatus, errors: [{ reason: "invalidPageToken" }] },
          });
        }
        if (
          url.searchParams.get("driveId") !== driveId ||
          url.searchParams.get("includeItemsFromAllDrives") !== "true"
        ) {
          state.violations.push("changes.list sem driveId e includeItemsFromAllDrives");
        }
        const desde = Number(url.searchParams.get("pageToken"));
        const tamanho = Number(url.searchParams.get("pageSize") ?? "100");
        const fim = Math.min(changeLog.length, desde + tamanho);
        const changes = changeLog.slice(desde, fim).map((id) => {
          const f = files.get(id);
          return f
            ? {
                fileId: id,
                removed: false,
                file: toResource(
                  f,
                  "id,name,mimeType,size,sha256Checksum,parents,trashed,appProperties",
                ),
              }
            : { fileId: id, removed: true };
        });
        return json(
          res,
          200,
          fim < changeLog.length
            ? { changes, nextPageToken: String(fim) }
            : { changes, newStartPageToken: String(fim) },
        );
      }

      const pm = /^\/drive\/v3\/files\/([^/]+)$/.exec(url.pathname);
      if (method === "PATCH" && pm) {
        if (state.patchStatus !== null) {
          return json(res, state.patchStatus, { error: { code: state.patchStatus } });
        }
        const f = files.get(pm[1]!);
        if (!f) return json(res, 404, { error: { code: 404 } });
        const patch = JSON.parse(body.toString("utf8")) as Record<string, unknown>;
        state.patches.push({ id: f.id, body: patch });
        if (typeof patch["trashed"] === "boolean") f.trashed = patch["trashed"];
        changeLog.push(f.id);
        return json(res, 200, toResource(f, url.searchParams.get("fields")));
      }
      const m = /^\/drive\/v3\/files\/([^/]+)$/.exec(url.pathname);
      if (method === "GET" && m) {
        const f = files.get(m[1]!);
        if (!f) return json(res, 404, { error: { code: 404 } });
        if (url.searchParams.get("alt") === "media") {
          res.writeHead(200, { "content-type": f.mimeType });
          return void res.end(f.bytes);
        }
        return json(res, 200, toResource(f, url.searchParams.get("fields")));
      }
      state.violations.push(`pedido inesperado ${method} ${url.pathname}`);
      return json(res, 404, { error: "unexpected" });
    })();
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const addr = server.address();
  if (!addr || typeof addr === "string") throw new Error("sem porta");
  state.url = `http://127.0.0.1:${addr.port}`;
  return state;
}
