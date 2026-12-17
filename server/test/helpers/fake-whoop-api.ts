import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import type { WhoopDay } from "../../src/seed/whoop.js";

export interface WhoopApiRequest {
  path: string;
  params: URLSearchParams;
  authorization: string | undefined;
}

export interface FakeWhoopApi {
  /** Base da API (equivale a https://api.prod.whoop.com/developer). */
  baseUrl: string;
  requests: WhoopApiRequest[];
  /** Os dias servidos (mutáveis: os testes alteram registos antes de sincronizar). */
  days: WhoopDay[];
  /** Resposta forçada a um pedido (null = resposta normal). `n` é o número do pedido (1, 2, ...). */
  intercept: (
    f:
      | ((
          req: WhoopApiRequest,
          n: number,
        ) => { status: number; headers?: Record<string, string> } | null)
      | null,
  ) => void;
  close: () => Promise<void>;
}

type Registo = Record<string, unknown>;

const CAMPOS: Record<string, { tempo: string; registos: (d: WhoopDay) => Registo[] }> = {
  "/v2/cycle": { tempo: "start", registos: (d) => [d.cycle as unknown as Registo] },
  "/v2/recovery": { tempo: "created_at", registos: (d) => [d.recovery as unknown as Registo] },
  "/v2/activity/sleep": { tempo: "start", registos: (d) => [d.sleep as unknown as Registo] },
  "/v2/activity/workout": { tempo: "start", registos: (d) => d.workouts as unknown as Registo[] },
};

/**
 * Servidor HTTP local que imita a API de dados da Whoop (v2) com respostas construídas a partir
 * do gerador (regra 28: nenhum teste chama a API real). Filtra por start/end, ordena do mais
 * recente para o mais antigo e pagina com `nextToken` (máximo de 25 por página).
 */
export async function startFakeWhoopApi(days: WhoopDay[]): Promise<FakeWhoopApi> {
  const requests: WhoopApiRequest[] = [];
  let interceptor: Parameters<FakeWhoopApi["intercept"]>[0] = null;
  const estado = { days };
  const server: Server = createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://localhost");
    const path = url.pathname.replace(/^\/developer/, "");
    const pedido: WhoopApiRequest = {
      path,
      params: url.searchParams,
      authorization: req.headers.authorization,
    };
    requests.push(pedido);
    const json = (status: number, corpo: unknown, headers: Record<string, string> = {}) => {
      res.writeHead(status, { "content-type": "application/json", ...headers });
      res.end(JSON.stringify(corpo));
    };
    const forcada = interceptor?.(pedido, requests.length);
    if (forcada) return json(forcada.status, { error: "forçado" }, forcada.headers);
    if (!req.headers.authorization?.startsWith("Bearer ")) return json(401, {});
    if (path === "/v2/user/measurement/body") {
      return json(200, { height_meter: 1.78, weight_kilogram: 79.4, max_heart_rate: 187 });
    }
    const campo = CAMPOS[path];
    if (!campo) return json(404, {});
    const limite = Number(url.searchParams.get("limit") ?? "10");
    if (!Number.isInteger(limite) || limite < 1 || limite > 25) return json(400, {});
    const start = url.searchParams.get("start");
    const end = url.searchParams.get("end");
    const todos = estado.days
      .flatMap(campo.registos)
      .filter((r) => {
        const t = String(r[campo.tempo]);
        return (!start || t >= start) && (!end || t < end);
      })
      .sort((a, b) => String(b[campo.tempo]).localeCompare(String(a[campo.tempo])));
    const token = url.searchParams.get("nextToken");
    const inicio = token ? Number(Buffer.from(token, "base64url").toString("utf8")) : 0;
    const pagina = todos.slice(inicio, inicio + limite);
    const proximo = inicio + limite < todos.length ? inicio + limite : null;
    json(200, {
      records: pagina,
      next_token: proximo === null ? null : Buffer.from(String(proximo)).toString("base64url"),
    });
  });
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return {
    baseUrl: `${base}/developer`,
    requests,
    get days() {
      return estado.days;
    },
    set days(d: WhoopDay[]) {
      estado.days = d;
    },
    intercept: (f) => {
      interceptor = f;
    },
    close: () =>
      new Promise<void>((ok) => {
        server.close(() => ok());
        server.closeAllConnections();
      }),
  };
}
