import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";

export interface TokenRequest {
  params: URLSearchParams;
}

export interface FakeBrandServer {
  /** URL do endpoint de tokens. */
  tokenUrl: string;
  authUrl: string;
  requests: TokenRequest[];
  /** Resposta a dar ao próximo pedido; por omissão, tokens novos numerados. */
  respond: (r: (req: TokenRequest, n: number) => { status: number; body: unknown }) => void;
  close: () => Promise<void>;
}

async function lerCorpo(req: IncomingMessage): Promise<string> {
  const partes: Buffer[] = [];
  for await (const p of req) partes.push(p as Buffer);
  return Buffer.concat(partes).toString("utf8");
}

/** Servidor HTTP local que imita o endpoint de tokens OAuth de uma marca (regra 28: sem rede). */
export async function startFakeBrand(opts: { expiresIn?: number } = {}): Promise<FakeBrandServer> {
  const requests: TokenRequest[] = [];
  let resposta: Parameters<FakeBrandServer["respond"]>[0] = (_req, n) => ({
    status: 200,
    body: {
      access_token: `acesso-${n}`,
      refresh_token: `refresh-${n}`,
      expires_in: opts.expiresIn ?? 3600,
      token_type: "bearer",
      scope: "daily spo2",
    },
  });
  const server: Server = createServer((req, res) => {
    void (async () => {
      const params = new URLSearchParams(await lerCorpo(req));
      const pedido = { params };
      requests.push(pedido);
      const { status, body } = resposta(pedido, requests.length);
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify(body));
    })();
  });
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return {
    tokenUrl: `${base}/token`,
    authUrl: `${base}/authorize`,
    requests,
    respond: (r) => {
      resposta = r;
    },
    close: () =>
      new Promise<void>((ok) => {
        server.close(() => ok());
        server.closeAllConnections();
      }),
  };
}
