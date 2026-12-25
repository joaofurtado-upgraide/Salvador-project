import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { errorCode, log } from "../src/log.js";

let linhas: string[];

function capturar(): void {
  linhas = [];
  const escrever = (chunk: string | Uint8Array): boolean => {
    linhas.push(String(chunk));
    return true;
  };
  vi.spyOn(process.stdout, "write").mockImplementation(escrever);
  vi.spyOn(process.stderr, "write").mockImplementation(escrever);
}

describe("log (QR3: sem dados de saúde)", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-01-01T00:00:00.000Z"));
    capturar();
    delete process.env["LOG_LEVEL"];
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    delete process.env["LOG_LEVEL"];
  });

  it("deixa passar só chaves permitidas e descarta dados de saúde", () => {
    log.info("tool.call", {
      hrv: 58,
      value: "140/80",
      text: "nota para o médico",
      filename: "analises.pdf",
      tool: "add_measurement",
    });
    const saida = linhas.join("");
    expect(saida).toContain("add_measurement");
    expect(saida).toContain('"tool"');
    for (const proibido of ["58", "140/80", "nota", "analises.pdf", "hrv"]) {
      expect(saida).not.toContain(proibido);
    }
  });

  it("escreve uma linha JSON com level, event e time", () => {
    log.info("arranque.ok", { count: 3 });
    expect(linhas).toHaveLength(1);
    const obj = JSON.parse(linhas[0] ?? "") as Record<string, unknown>;
    expect(obj["level"]).toBe("info");
    expect(obj["event"]).toBe("arranque.ok");
    expect(typeof obj["time"]).toBe("string");
    expect(obj["count"]).toBe(3);
  });

  it("descarta valores permitidos que não sejam string, number, boolean ou null", () => {
    log.info("filtro.tipos", {
      tool: { nested: "x" },
      path: ["a"],
      status: 200,
      result: true,
      error_code: null,
      method: undefined,
    });
    const obj = JSON.parse(linhas[0] ?? "") as Record<string, unknown>;
    expect(obj).not.toHaveProperty("tool");
    expect(obj).not.toHaveProperty("path");
    expect(obj).not.toHaveProperty("method");
    expect(obj["status"]).toBe(200);
    expect(obj["result"]).toBe(true);
    expect(obj["error_code"]).toBeNull();
  });

  it("corta strings a 200 caracteres", () => {
    log.info("corte.texto", { path: "a".repeat(500) });
    const obj = JSON.parse(linhas[0] ?? "") as Record<string, unknown>;
    expect(obj["path"]).toBe("a".repeat(200));
  });

  it("substitui eventos inválidos por invalid_event", () => {
    log.info("Evento Com Espaços e dados 140/80");
    const obj = JSON.parse(linhas[0] ?? "") as Record<string, unknown>;
    expect(obj["event"]).toBe("invalid_event");
    expect(linhas.join("")).not.toContain("140/80");
  });

  it("não deixa os campos fixos serem substituídos", () => {
    log.info("campos.fixos", { level: "x", event: "y", time: "z" });
    const obj = JSON.parse(linhas[0] ?? "") as Record<string, unknown>;
    expect(obj["level"]).toBe("info");
    expect(obj["event"]).toBe("campos.fixos");
  });

  it("respeita LOG_LEVEL", () => {
    process.env["LOG_LEVEL"] = "warn";
    log.debug("nivel.debug");
    log.info("nivel.info");
    expect(linhas).toHaveLength(0);
    log.warn("nivel.warn");
    log.error("nivel.error");
    expect(linhas).toHaveLength(2);
  });

  it("usa info por omissão, que descarta debug", () => {
    log.debug("nivel.debug");
    expect(linhas).toHaveLength(0);
    log.info("nivel.info");
    expect(linhas).toHaveLength(1);
  });
});

describe("errorCode (QR3: nunca a mensagem)", () => {
  it("usa o code do pg e ignora a mensagem com valores", () => {
    const erro = Object.assign(new Error('valor "140/80" viola a restrição X'), { code: "23505" });
    expect(errorCode(erro)).toBe("23505");
  });
  it("olha para a causa e depois para o nome da classe", () => {
    const envolvido = new Error("Falha: valor 58", {
      cause: Object.assign(new Error("x"), { code: "22P02" }),
    });
    expect(errorCode(envolvido)).toBe("22P02");
    expect(errorCode(new TypeError("segredo 123"))).toBe("TypeError");
  });
  it("códigos com caracteres estranhos são ignorados; não-erros dão 'unknown'", () => {
    expect(errorCode(Object.assign(new Error("m"), { code: "a b: 140/80" }))).toBe("Error");
    const mau = Object.assign(new Error("m"), { code: "a b: 140/80" });
    mau.name = "nome estranho 140/80";
    expect(errorCode(mau)).toBe("unknown");
    expect(errorCode("texto com 140/80")).toBe("unknown");
    expect(errorCode(undefined)).toBe("unknown");
  });
});
