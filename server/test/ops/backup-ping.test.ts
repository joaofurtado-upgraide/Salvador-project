import { describe, expect, it, vi } from "vitest";
import { pingBackupHeartbeat } from "../../src/ops/backup-ping.js";

const URL_SECRETO = "https://hc-ping.example/abc-segredo-123";

describe("pingBackupHeartbeat", () => {
  it("faz um GET sem corpo nem parâmetros, com timeout de 10 s", async () => {
    const fetchFalso = vi.fn(async () => new Response(null, { status: 200 }));
    await expect(pingBackupHeartbeat(URL_SECRETO, fetchFalso)).resolves.toBe(true);
    expect(fetchFalso).toHaveBeenCalledTimes(1);
    const [url, init] = fetchFalso.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(URL_SECRETO);
    expect(init.method).toBe("GET");
    expect(init.body).toBeUndefined();
    expect(init.signal).toBeInstanceOf(AbortSignal);
  });

  it("resposta não 2xx: devolve false, sem lançar", async () => {
    const f = vi.fn(async () => new Response(null, { status: 500 }));
    await expect(pingBackupHeartbeat(URL_SECRETO, f)).resolves.toBe(false);
  });

  it("falha de rede: devolve false, sem lançar e sem o URL no log", async () => {
    const escrito: string[] = [];
    const nivelAntes = process.env["LOG_LEVEL"];
    process.env["LOG_LEVEL"] = "warn";
    const espia = vi.spyOn(process.stderr, "write").mockImplementation((c) => {
      escrito.push(String(c));
      return true;
    });
    const espiaOut = vi.spyOn(process.stdout, "write").mockImplementation((c) => {
      escrito.push(String(c));
      return true;
    });
    try {
      const f = vi.fn(async () => {
        throw new Error(`ligação a ${URL_SECRETO} falhou`);
      });
      await expect(pingBackupHeartbeat(URL_SECRETO, f)).resolves.toBe(false);
    } finally {
      espia.mockRestore();
      espiaOut.mockRestore();
      if (nivelAntes === undefined) delete process.env["LOG_LEVEL"];
      else process.env["LOG_LEVEL"] = nivelAntes;
    }
    const tudo = escrito.join("");
    expect(tudo).toContain("backup.heartbeat_failed");
    expect(tudo).not.toContain("segredo");
    expect(tudo).not.toContain("hc-ping");
  });

  it("timeout: o sinal aborta a chamada pendente", async () => {
    vi.useFakeTimers();
    try {
      const f = vi.fn(
        (_u: string | URL | Request, init?: RequestInit) =>
          new Promise<Response>((_res, rej) => {
            init!.signal!.addEventListener("abort", () => rej(new Error("abortado")));
          }),
      );
      const p = pingBackupHeartbeat(URL_SECRETO, f);
      await vi.advanceTimersByTimeAsync(10_001);
      await expect(p).resolves.toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });
});
