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
  const files = new Map<string, FakeFile>();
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
