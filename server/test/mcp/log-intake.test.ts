/* eslint-disable @typescript-eslint/no-explicit-any */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { addSupplement } from "../../src/domain/supplements.js";
import { createMigratedDatabase, type TestDatabase } from "../helpers/db.js";
import { ctx, openAppDb } from "../helpers/domain.js";
import { criarCliente, type Cliente } from "../helpers/read-tools.js";

let tdb: TestDatabase;
let h: ReturnType<typeof openAppDb>;
let cliente: Cliente;
const ids: Record<string, string> = {};

beforeAll(async () => {
  tdb = await createMigratedDatabase();
  h = openAppDb(tdb.appUrl);
  for (const [name, block] of [
    ["D3+K2", "manha"],
    ["Magnésio", "manha"],
    ["Creatina", "manha"],
  ] as const) {
    const s = await addSupplement(h.db, ctx, {
      name,
      dose: "1",
      block,
      started_on: "2026-12-01",
    });
    ids[name] = s.id;
  }
  cliente = criarCliente(h.db);
});
afterAll(async () => {
  await h.pool.end();
  await tdb.drop();
});

describe("log_intake", () => {
  it('"tomei todos menos o magnésio": o Claude passa os ids certos', async () => {
    const r = await cliente.chamar("log_intake", {
      answer: "taken",
      supplement_ids: [ids["D3+K2"], ids["Creatina"]],
    });
    expect(r.body.result.isError).toBeFalsy();
    const s = r.body.result.structuredContent;
    expect(s).toMatchObject({ date: "2026-12-14", answer: "taken", recorded: 2, replayed: false });
    expect(s.items.map((i: any) => i.name).sort()).toEqual(["Creatina", "D3+K2"]);
    const q = await cliente.chamar("get_intakes", { from: "2026-12-14", to: "2026-12-14" });
    const sups = q.body.result.structuredContent.days[0].blocks[0].supplements;
    expect(Object.fromEntries(sups.map((x: any) => [x.name, x.status]))).toEqual({
      "D3+K2": "taken",
      Creatina: "taken",
      Magnésio: "pending",
    });
  });

  it("repetir devolve replayed; sem bloco nem ids devolve erro em português", async () => {
    const r = await cliente.chamar("log_intake", { answer: "taken", block: "manha" });
    expect(r.body.result.structuredContent).toMatchObject({ recorded: 1, replayed: false });
    const outra = await cliente.chamar("log_intake", { answer: "taken", block: "manha" });
    expect(outra.body.result.structuredContent).toMatchObject({ recorded: 0, replayed: true });
    const mau = await cliente.chamar("log_intake", { answer: "taken" });
    expect(mau.body.result.isError).toBe(true);
    expect(mau.body.result.content[0].text).toMatch(/bloco|suplemento/i);
  });

  it("anunciada como escrita idempotente", async () => {
    const { key, sha256 } = (await import("../helpers/mcp.js")).novaChave();
    const { createApp } = await import("../../src/http/app.js");
    const { loadConfig } = await import("../../src/config.js");
    const { rpc } = await import("../helpers/mcp.js");
    const app = createApp({
      config: loadConfig({ NODE_ENV: "test", MCP_API_KEY_SHA256: sha256 }),
      db: h.db,
    });
    const t = (await rpc(app, key, "tools/list")).body.result.tools.find(
      (x: any) => x.name === "log_intake",
    );
    expect(t.title).toBe("Registar tomas");
    expect(t.annotations).toMatchObject({
      readOnlyHint: false,
      destructiveHint: true,
      idempotentHint: true,
      openWorldHint: false,
    });
  });
});
