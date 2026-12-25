import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import type { OuraDay } from "../../src/seed/oura.js";

export interface OuraApiRequest {
  path: string;
  params: URLSearchParams;
  authorization: string | undefined;
  userAgent: string | undefined;
}

export interface FakeOuraApi {
  /** Base da API (equivale a https://api.ouraring.com). */
  baseUrl: string;
  requests: OuraApiRequest[];
  /** Os dias servidos (mutáveis: os testes alteram registos antes de sincronizar). */
  days: OuraDay[];
  /** Registos que o gerador não tem (treinos, stress, sestas...), por endpoint. Cada um leva `day`. */
  extras: Record<string, Record<string, unknown>[]>;
  /** Resposta forçada a um pedido (null = resposta normal). `n` é o número do pedido (1, 2, ...). */
  intercept: (
    f:
      | ((
          req: OuraApiRequest,
          n: number,
        ) => { status: number; headers?: Record<string, string> } | null)
      | null,
  ) => void;
  close: () => Promise<void>;
}

export interface FakeOuraOptions {
  /** Registos por página (a Oura não deixa escolher; o falso usa um valor pequeno para paginar). */
  pageSize?: number;
  /**
   * O que o falso ASSUME sobre o limite `end_date` (ADR 0004: a confirmar no primeiro uso real).
   * true (omissão): o dia de `end_date` entra. false: só os dias anteriores.
   */
  endDateInclusive?: boolean;
}

type Registo = Record<string, unknown>;

const DIARIOS: Record<string, (d: OuraDay) => Registo[]> = {
  sleep: (d) => [d.sleep as unknown as Registo],
  daily_sleep: (d) => [d.daily_sleep as unknown as Registo],
  daily_readiness: (d) => [d.daily_readiness as unknown as Registo],
  daily_spo2: (d) => [d.daily_spo2 as unknown as Registo],
  daily_activity: (d) => [d.daily_activity as unknown as Registo],
  daily_stress: () => [],
  workout: () => [],
};

const DATA = /^\d{4}-\d{2}-\d{2}$/;
const INSTANTE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/;

/**
 * Servidor HTTP local que imita a API de dados da Oura (v2) com respostas construídas a partir do
 * gerador (regra 28: nenhum teste chama a API real). Contrato assumido, que os testes verificam:
 * - os endpoints de coleção só aceitam `start_date` e `end_date` (AAAA-MM-DD); `start_datetime`
 *   é recusado (400), tal como o `heartrate` recusa `start_date`;
 * - o `heartrate` só aceita `start_datetime` e `end_datetime` (ISO 8601);
 * - `start_date` é inclusivo; `end_date` é inclusivo (configurável em `endDateInclusive`);
 * - resposta `{ data, next_token }`, paginada com `next_token`; exige `User-Agent`.
 */
export async function startFakeOuraApi(
  days: OuraDay[],
  options: FakeOuraOptions = {},
): Promise<FakeOuraApi> {
  const requests: OuraApiRequest[] = [];
  let interceptor: Parameters<FakeOuraApi["intercept"]>[0] = null;
  const estado = { days, extras: {} as Record<string, Registo[]> };
  const tamanho = options.pageSize ?? 25;
  const inclusivo = options.endDateInclusive ?? true;
  const server: Server = createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://localhost");
    const path = url.pathname;
    const pedido: OuraApiRequest = {
      path,
      params: url.searchParams,
      authorization: req.headers.authorization,
      userAgent: req.headers["user-agent"],
    };
    requests.push(pedido);
    const json = (status: number, corpo: unknown, headers: Record<string, string> = {}) => {
      res.writeHead(status, { "content-type": "application/json", ...headers });
      res.end(JSON.stringify(corpo));
    };
    const forcada = interceptor?.(pedido, requests.length);
    if (forcada) return json(forcada.status, { error: "forçado" }, forcada.headers);
    if (!req.headers.authorization?.startsWith("Bearer ")) return json(401, {});
    if (req.headers["user-agent"] !== "health-hub") return json(400, { detail: "user-agent" });

    const m = /^\/v2\/usercollection\/([a-z_0-9]+)$/.exec(path);
    const nome = m?.[1];
    const p = url.searchParams;
    let registos: Registo[];
    let filtrar: (r: Registo) => boolean;
    if (nome === "heartrate") {
      // O endpoint "diferente": instantes, nunca dias.
      const s = p.get("start_datetime");
      const e = p.get("end_datetime");
      if (p.has("start_date") || p.has("end_date")) return json(400, {});
      if (!s || !e || !INSTANTE.test(s) || !INSTANTE.test(e)) return json(400, {});
      registos = [];
      filtrar = () => true;
    } else if (nome && DIARIOS[nome]) {
      if (p.has("start_datetime") || p.has("end_datetime")) return json(400, {});
      const s = p.get("start_date");
      const e = p.get("end_date");
      if (!s || !e || !DATA.test(s) || !DATA.test(e)) return json(400, {});
      registos = [
        ...estado.days.flatMap(DIARIOS[nome] as (d: OuraDay) => Registo[]),
        ...(estado.extras[nome] ?? []),
      ];
      filtrar = (r) => {
        const dia = String(r["day"]);
        return dia >= s && (inclusivo ? dia <= e : dia < e);
      };
    } else return json(404, {});

    const todos = registos
      .filter(filtrar)
      .sort((a, b) => String(a["day"]).localeCompare(String(b["day"])));
    const token = p.get("next_token");
    const inicio = token ? Number(Buffer.from(token, "base64url").toString("utf8")) : 0;
    if (!Number.isInteger(inicio) || inicio < 0) return json(400, {});
    const pagina = todos.slice(inicio, inicio + tamanho);
    const proximo = inicio + tamanho < todos.length ? inicio + tamanho : null;
    json(200, {
      data: pagina,
      next_token: proximo === null ? null : Buffer.from(String(proximo)).toString("base64url"),
    });
  });
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return {
    baseUrl: base,
    requests,
    get days() {
      return estado.days;
    },
    set days(d: OuraDay[]) {
      estado.days = d;
    },
    get extras() {
      return estado.extras;
    },
    set extras(e: Record<string, Registo[]>) {
      estado.extras = e;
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
