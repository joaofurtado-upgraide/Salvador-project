/* eslint-disable @typescript-eslint/no-explicit-any */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadConfig } from "../../src/config.js";
import { INSTRUCTIONS } from "../../src/mcp/instructions.js";
import { createApp } from "../../src/http/app.js";
import { createMigratedDatabase, type TestDatabase } from "../helpers/db.js";
import { contagensFactos, openAppDb } from "../helpers/domain.js";
import { INIT_PARAMS, novaChave, rpc } from "../helpers/mcp.js";
import { criarCliente, type Cliente } from "../helpers/read-tools.js";

let tdb: TestDatabase;
let h: ReturnType<typeof openAppDb>;
let cliente: Cliente;
beforeAll(async () => {
  tdb = await createMigratedDatabase();
  h = openAppDb(tdb.appUrl);
  cliente = criarCliente(h.db);
});
afterAll(async () => {
  await h.pool.end();
  await tdb.drop();
});

describe("add_note", () => {
  it("grava em arquivo.note e archive_text, com fontes, sem tocar em factos", async () => {
    const antes = await contagensFactos(h.db);
    const sources = [{ title: "Fonte fictícia", url: "https://exemplo.pt/a" }];
    const r = await cliente.chamar("add_note", {
      text: "guarda isto: magnésio e ramipril",
      topic: "Interações",
      sources,
    });
    expect(r.body.result.isError).toBeFalsy();
    const s = r.body.result.structuredContent;
    expect(s).toMatchObject({ topic: "Interações", sources });
    expect(s.confirmation_pt).toMatch(/arquivo/i);
    const n = await h.db.query<any>("select text, sources from arquivo.note where id = $1", [s.id]);
    expect(n.rows[0]).toEqual({ text: "guarda isto: magnésio e ramipril", sources });
    const a = await h.db.query<any>("select body from arquivo.archive_text where note_id = $1", [
      s.id,
    ]);
    expect(a.rows).toHaveLength(1);
    expect(await contagensFactos(h.db)).toEqual(antes);
  });

  it("entrada inválida devolve erro em português", async () => {
    const r = await cliente.chamar("add_note", { text: "" });
    expect(r.body.result.isError).toBe(true);
    expect(r.body.result.content[0].text).toMatch(/inválid|texto/i);
  });
});

describe("update_profile", () => {
  it("atualiza o perfil e a medicação; sem mudanças devolve changed false", async () => {
    const r = await cliente.chamar("update_profile", {
      weight_kg: 81,
      medication_add: [{ name: "Ramipril", dose: "5 mg", schedule: "manhã" }],
    });
    expect(r.body.result.isError).toBeFalsy();
    const s = r.body.result.structuredContent;
    expect(s.changed).toBe(true);
    expect(s.summary_pt).toMatch(/Ramipril/);
    const id = s.medication_added[0].id;
    const igual = await cliente.chamar("update_profile", { weight_kg: 81 });
    expect(igual.body.result.structuredContent.changed).toBe(false);
    const p = await cliente.chamar("update_profile", { medication_stop: [{ id }] });
    expect(p.body.result.structuredContent.medication_stopped).toHaveLength(1);
    const g = await cliente.chamar("get_profile", { include_stopped: true });
    expect(g.body.result.structuredContent.stopped[0].name).toBe("Ramipril");
  });

  it("id desconhecido devolve erro", async () => {
    const r = await cliente.chamar("update_profile", {
      medication_stop: [{ id: "00000000-0000-4000-8000-000000000000" }],
    });
    expect(r.body.result.isError).toBe(true);
  });
});

describe("instruções", () => {
  it("contêm as regras da C2 e da C5 (por expressões-chave)", async () => {
    const { key, sha256 } = novaChave();
    const app = createApp({
      config: loadConfig({ NODE_ENV: "test", MCP_API_KEY_SHA256: sha256 }),
      db: h.db,
    });
    const r = await rpc(app, key, "initialize", INIT_PARAMS);
    const instr: string = r.body.result.instructions;
    expect(instr).toBe(INSTRUCTIONS);
    // pesquisa na web nunca é facto; nota só a pedido, com add_note
    expect(instr).toMatch(/pesquisa na web/i);
    expect(instr).toMatch(/nunca.*facto/i);
    expect(instr).toMatch(/add_note/);
    expect(instr).toMatch(/pede/i);
    // sim/não ou número, sem diagnosticar nem prescrever
    expect(instr).toMatch(/sim\/n[ãa]o/i);
    expect(instr).toMatch(/diagnostiqu/i);
    expect(instr).toMatch(/prescrev|prescri/i);
    // interações antes de add_supplement
    expect(instr).toMatch(/get_supplements/);
    expect(instr).toMatch(/get_profile/);
    expect(instr).toMatch(/intera[çc][õo]es/i);
    expect(instr).toMatch(/fontes/i);
  });
});

describe("upsert_doctor", () => {
  it("guarda o médico, aparece em get_profile e repetir não duplica", async () => {
    const r = await cliente.chamar("upsert_doctor", {
      name: "Dra. Teste Fictícia",
      specialty: "dermatologia",
      language: "fr",
      email: "teste@exemplo.pt",
      clinic: "Clínica Fictícia",
    });
    expect(r.body.result.isError).toBeFalsy();
    const s = r.body.result.structuredContent;
    expect(s).toMatchObject({ created: true, changed: true });
    const de = await cliente.chamar("upsert_doctor", {
      name: "dra. teste ficticia",
      specialty: "Dermatologia",
    });
    expect(de.body.result.structuredContent).toMatchObject({
      id: s.id,
      created: false,
      changed: false,
    });
    const p = await cliente.chamar("get_profile", {});
    const d = p.body.result.structuredContent.doctors.find((x: any) => x.id === s.id);
    expect(d).toMatchObject({
      language: "fr",
      email: "teste@exemplo.pt",
      clinic: "Clínica Fictícia",
    });
  });

  it("língua ou email inválidos devolvem erro em português", async () => {
    const a = await cliente.chamar("upsert_doctor", { name: "X", language: "de" });
    expect(a.body.result.isError).toBe(true);
    const b = await cliente.chamar("upsert_doctor", { name: "X", email: "nao-e-email" });
    expect(b.body.result.isError).toBe(true);
  });

  it("as instruções trazem as regras do email para o médico", () => {
    expect(INSTRUCTIONS).toMatch(/língua dele/);
    expect(INSTRUCTIONS).toMatch(/Nunca envias o email/);
    expect(INSTRUCTIONS).toMatch(/ligação do dossiê/);
  });
});
