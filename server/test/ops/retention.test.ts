import { describe, expect, it } from "vitest";
import { backupKey, dayOfKey, selectRetention } from "../../src/ops/retention.js";

function dias(inicio: string, n: number): string[] {
  const d = new Date(`${inicio}T00:00:00Z`);
  return Array.from({ length: n }, (_, i) => {
    const x = new Date(d.getTime() + i * 86_400_000);
    return backupKey(x.toISOString().slice(0, 10));
  });
}

describe("retenção dos backups", () => {
  it("chave por dia e dia por chave", () => {
    expect(backupKey("2026-12-16")).toBe("backups/2026/12/16.dump.enc");
    expect(dayOfKey("backups/2026/12/16.dump.enc")).toBe("2026-12-16");
    expect(dayOfKey("backups/2026/12/16.txt")).toBeNull();
    expect(() => backupKey("16/12/2026")).toThrow();
  });

  it("até 30 backups não se apaga nada", () => {
    const keys = dias("2026-12-01", 16);
    expect(selectRetention(keys).remove).toEqual([]);
  });

  it("guarda os 30 mais recentes e o do dia 1 de cada mês (até 12 meses)", () => {
    // 400 dias seguidos: 2025-11-01 a 2026-12-05
    const keys = dias("2025-11-01", 400);
    const { keep, remove } = selectRetention(keys);
    const mantidos = new Set(keep);
    // os 30 mais recentes
    for (const k of keys.slice(-30)) expect(mantidos.has(k)).toBe(true);
    expect(mantidos.has(keys[keys.length - 31]!)).toBe(false);
    // dia 1 dos últimos 12 meses (2026-01 a 2026-12), mas não do 11.º anterior
    for (let m = 1; m <= 12; m++) {
      const mes = String(m).padStart(2, "0");
      expect(mantidos.has(`backups/2026/${mes}/01.dump.enc`)).toBe(true);
    }
    expect(mantidos.has("backups/2025/12/01.dump.enc")).toBe(false);
    expect(mantidos.has("backups/2025/11/01.dump.enc")).toBe(false);
    expect(keep.length + remove.length).toBe(keys.length);
    expect(keep.length).toBeLessThanOrEqual(30 + 12);
  });

  it("mês sem dia 1: conta o mais antigo desse mês", () => {
    const keys = [...dias("2026-01-05", 3), ...dias("2026-12-01", 40)];
    const { keep } = selectRetention(keys, { daily: 2, monthly: 12 });
    expect(keep).toContain("backups/2026/01/05.dump.enc");
    expect(keep).not.toContain("backups/2026/01/06.dump.enc");
  });

  it("nunca apaga chaves que não são backups", () => {
    const { keep, remove } = selectRetention(["backups/lixo.txt", "backups/2026/12/01.dump.enc"], {
      daily: 0,
      monthly: 0,
    });
    expect(keep).toEqual([]);
    expect(remove).toEqual(["backups/2026/12/01.dump.enc"]);
  });

  it("uma falha de dias (backup em falta) não faz apagar os mais antigos", () => {
    const keys = [...dias("2026-10-01", 5), ...dias("2026-12-10", 5)];
    expect(selectRetention(keys).remove).toEqual([]);
  });
});
