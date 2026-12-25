import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { generate } from "../../src/seed/generate.js";
import { loadSeed } from "../../src/seed/load.js";
import { createMigratedDatabase, type TestDatabase } from "../helpers/db.js";
import { openAppDb } from "../helpers/domain.js";
import { ANCORA, criarCliente, type Cliente } from "../helpers/read-tools.js";

const KEY = "f".repeat(48);
let tdb: TestDatabase;
let h: ReturnType<typeof openAppDb>;
let cliente: Cliente;
let semChave: Cliente;

beforeAll(async () => {
  tdb = await createMigratedDatabase();
  h = openAppDb(tdb.appUrl);
  await loadSeed(h.db, generate({ seed: "teste-dossie-mcp", anchorDate: ANCORA }));
  cliente = criarCliente(
    h.db,
    undefined,
    {},
    { DOSSIER_LINK_KEY: KEY, PUBLIC_HOSTNAMES: "hh.example" },
  );
  semChave = criarCliente(h.db);
}, 120_000);
afterAll(async () => {
  await h.pool.end();
  await tdb.drop();
});

describe("get_dossier_data", () => {
  it("devolve as secções pedidas, com origem, só de SQL", async () => {
    const r = await cliente.chamar("get_dossier_data", { sections: ["labs", "measurements"] });
    expect(r.body.result.isError).toBeFalsy();
    const s = r.body.result.structuredContent;
    expect(s.sections).toEqual(["labs", "measurements"]);
    expect(s.labs.length).toBeGreaterThan(0);
    expect(s.labs[0].rows[0]).toHaveProperty("origin_document");
    expect(s.labs[0].rows[0]).toHaveProperty("ref_status");
    expect(s.medication).toBeUndefined();
    expect(JSON.stringify(s).length).toBeLessThan(100_000);
  });

  it("recusa entrada inválida em português", async () => {
    const r = await cliente.chamar("get_dossier_data", { from: "2026-02-01", to: "2026-01-01" });
    expect(r.body.result.isError).toBe(true);
    expect(r.body.result.content[0].text).toContain("from tem de ser anterior");
  });
});

describe("build_dossier", () => {
  it("devolve a ligação assinada para a api (https, 15 minutos)", async () => {
    const r = await cliente.chamar("build_dossier", { sections: ["medication"], language: "es" });
    expect(r.body.result.isError).toBeFalsy();
    const s = r.body.result.structuredContent;
    expect(s.url).toMatch(/^https:\/\/hh\.example\/v1\/dossier\//);
    expect(s.language).toBe("es");
    expect(s.expires_at).toBe("2026-12-14T10:15:00.000Z");
  });

  it("sem DOSSIER_LINK_KEY responde com erro claro", async () => {
    const r = await semChave.chamar("build_dossier", {});
    expect(r.body.result.isError).toBe(true);
    expect(r.body.result.content[0].text).toContain("DOSSIER_LINK_KEY");
  });
});
