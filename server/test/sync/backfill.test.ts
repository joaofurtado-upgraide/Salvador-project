import { afterEach, describe, expect, it } from "vitest";
import { loadConfig } from "../../src/config.js";
import { OperatorError } from "../../src/domain/errors.js";
import { addDays } from "../../src/domain/time.js";
import { parseBackfillArgs, runBackfill } from "../../src/sync/backfill.js";
import { AGORA, criarAmbiente, dados, semEsperas, type Ambiente } from "./helpers.js";

describe("parseBackfillArgs", () => {
  const hoje = new Date("2026-12-16T10:00:00Z");
  it("aceita --brand whoop --from AAAA-MM-DD (com espaço ou =)", () => {
    expect(parseBackfillArgs(["--brand", "whoop", "--from", "2025-01-01"], hoje)).toEqual({
      brand: "whoop",
      from: "2025-01-01",
    });
    expect(parseBackfillArgs(["--from=2025-01-01", "--brand=oura"], hoje)).toEqual({
      brand: "oura",
      from: "2025-01-01",
    });
  });
  it("recusa uso errado, datas inválidas e datas no futuro, com mensagens de operador", () => {
    const casos: string[][] = [
      [],
      ["--brand", "whoop"],
      ["--from", "2025-01-01"],
      ["--brand", "fitbit", "--from", "2025-01-01"],
      ["--brand", "whoop", "--from", "ontem"],
      ["--brand", "whoop", "--from", "2025-02-31"],
      ["--brand", "whoop", "--from", "2027-01-01"],
      ["--brand", "whoop", "--from"],
      ["--brand", "whoop", "--from", "2025-01-01", "--extra"],
    ];
    for (const c of casos) {
      expect(() => parseBackfillArgs(c, hoje), c.join(" ")).toThrow(OperatorError);
    }
  });
});

let a: Ambiente;

function correr(
  args: { brand: "whoop" | "oura"; from: string },
  extra: Partial<Parameters<typeof runBackfill>[1]> = {},
) {
  let saida = "";
  const p = runBackfill(args, {
    config: a.config,
    db: a.db,
    write: (t) => {
      saida += t;
    },
    now: () => AGORA,
    clock: semEsperas,
    ...extra,
  });
  return { p, saida: () => saida };
}

describe("runBackfill", () => {
  afterEach(async () => {
    await a.fechar();
  });

  it("puxa o histórico em blocos e escreve só contagens", async () => {
    a = await criarAmbiente();
    const c = correr({ brand: "whoop", from: addDays(dados().days[0] as string, -1) });
    await c.p;
    expect(c.saida()).toMatch(/Bloco 1\/4/);
    expect(c.saida()).toMatch(/Bloco 4\/4/);
    expect(c.saida()).toMatch(/Concluído: \d+ dias e \d+ treinos/);
    expect(c.saida()).not.toContain("acesso-falso");
    const r = await a.db.query<{ n: number }>("select count(*)::int as n from factos.daily_metric");
    expect(r.rows[0]!.n).toBeGreaterThan(1000);
    // O audit_log leva o canal operator.
    const au = await a.db.query(
      "select 1 from sistema.audit_log where action = 'upsert_daily_metrics' and channel = 'operator'",
    );
    expect(au.rowCount).toBeGreaterThan(0);
  });

  it("a Oura: puxa o histórico em blocos e escreve só contagens", async () => {
    a = await criarAmbiente({ oura: true });
    const c = correr({ brand: "oura", from: addDays(dados().days[0] as string, -1) });
    await c.p;
    expect(c.saida()).toMatch(/A puxar o histórico da Oura/);
    expect(c.saida()).toMatch(/Bloco 4\/4/);
    expect(c.saida()).toMatch(/Concluído: \d+ dias e 0 treinos/);
    expect(c.saida()).not.toContain("acesso-oura-falso");
    expect(a.api.requests).toHaveLength(0);
    const r = await a.db.query<{ n: number }>(
      "select count(*)::int as n from factos.daily_metric where (source_values->>'oura') is not null",
    );
    expect(r.rows[0]!.n).toBeGreaterThan(1000);
    const au = await a.db.query(
      "select 1 from sistema.audit_log where action = 'upsert_daily_metrics' and channel = 'operator'",
    );
    expect(au.rowCount).toBeGreaterThan(0);
  });

  it("a Oura desligada (OURA_ENABLED=false) recusa sem pedidos", async () => {
    a = await criarAmbiente({ oura: true, config: { OURA_ENABLED: "false" } });
    const c = correr({ brand: "oura", from: "2026-12-01" });
    await expect(c.p).rejects.toThrow("A Oura está desligada (OURA_ENABLED=false).");
    await expect(c.p).rejects.toBeInstanceOf(OperatorError);
    expect(a.oura.requests).toHaveLength(0);
  });

  it("a Oura sem credenciais diz que variáveis faltam", async () => {
    a = await criarAmbiente({ oura: true });
    await expect(
      correr({ brand: "oura", from: "2026-12-01" }, { config: loadConfig({ NODE_ENV: "test" }) }).p,
    ).rejects.toThrow(/OURA_CLIENT_ID/);
  });

  it("a Oura: needs_relogin, 401 e 403 dão mensagens de operador", async () => {
    a = await criarAmbiente({ oura: true });
    a.oura.intercept(() => ({ status: 401 }));
    await expect(correr({ brand: "oura", from: "2026-12-01" }).p).rejects.toThrow(
      /oauth:connect oura/,
    );
    a.oura.intercept(() => ({ status: 403 }));
    await expect(correr({ brand: "oura", from: "2026-12-01" }).p).rejects.toThrow(/subscrição/);
    a.oura.intercept(null);
    await a.db.query("update sistema.connection set status = 'needs_relogin' where brand = 'oura'");
    const pedidos = a.oura.requests.length;
    await expect(correr({ brand: "oura", from: "2026-12-01" }).p).rejects.toThrow(
      /oauth:connect oura/,
    );
    expect(a.oura.requests.length).toBe(pedidos);
  });

  it("sem credenciais diz que variáveis faltam", async () => {
    a = await criarAmbiente();
    await expect(
      correr({ brand: "whoop", from: "2025-01-01" }, { config: loadConfig({ NODE_ENV: "test" }) })
        .p,
    ).rejects.toThrow(/WHOOP_CLIENT_ID/);
  });

  it("ligação a precisar de novo login: mensagem de operador, sem pedidos", async () => {
    a = await criarAmbiente();
    await a.db.query(
      "update sistema.connection set status = 'needs_relogin' where brand = 'whoop'",
    );
    const c = correr({ brand: "whoop", from: "2025-01-01" });
    await expect(c.p).rejects.toThrow(/oauth:connect whoop/);
    await expect(c.p).rejects.toBeInstanceOf(OperatorError);
    expect(a.api.requests).toHaveLength(0);
  });

  it("a Whoop recusa o acesso: manda religar sem mostrar nada da resposta", async () => {
    a = await criarAmbiente();
    a.api.intercept(() => ({ status: 401 }));
    await expect(correr({ brand: "whoop", from: "2026-12-01" }).p).rejects.toThrow(
      /oauth:connect whoop/,
    );
  });

  it("repetir é seguro: os mesmos dias, sem duplicar", async () => {
    a = await criarAmbiente();
    const args = { brand: "whoop" as const, from: "2026-11-20" };
    await correr(args).p;
    const n = async () =>
      (await a.db.query<{ n: number }>("select count(*)::int as n from factos.daily_metric"))
        .rows[0]!.n;
    const antes = await n();
    await correr(args).p;
    expect(await n()).toBe(antes);
  });
});
