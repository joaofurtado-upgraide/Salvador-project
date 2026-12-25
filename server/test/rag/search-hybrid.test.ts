import { createHash } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { log } from "../../src/log.js";
import type { Db } from "../../src/db/db.js";
import {
  searchArchive,
  searchArchiveInput,
  textoParaEmbedding,
  type SearchDeps,
} from "../../src/domain/archive.js";
import { EmbeddingsError, type Embedder } from "../../src/embeddings/embedder.js";
import { createMigratedDatabase, withClient, type TestDatabase } from "../helpers/db.js";
import { insertDocument, openAppDb } from "../helpers/domain.js";

// Embedder de teste com vetores fixos em 3 dimensões: a pergunta fica em [1, 0, 0].
const MODELO = "stub-3d";
const stub: Embedder = {
  model: MODELO,
  dimensions: 3,
  embed: (textos) => Promise.resolve(textos.map(() => [1, 0, 0])),
};
const avariado: Embedder = {
  model: MODELO,
  dimensions: 3,
  embed: () => Promise.reject(new EmbeddingsError("embeddings_api_error")),
};

let tdb: TestDatabase;
let h: ReturnType<typeof openAppDb>;
let db: Db;
const ids: Record<string, string> = {};

const pesquisar = (
  query: string,
  extra: Record<string, unknown> = {},
  e?: Embedder,
  opcoes: Omit<SearchDeps, "embedder"> = {},
) => searchArchive(db, searchArchiveInput.parse({ query, ...extra }), { embedder: e, ...opcoes });
const nomes = (r: Awaited<ReturnType<typeof pesquisar>>) =>
  r.results.map((x) => Object.entries(ids).find(([, id]) => id === x.id)?.[0]);

async function texto(
  nome: string,
  title: string,
  body: string,
  recebido?: string,
): Promise<string> {
  // arquivo.document é só de acrescentar: a data de receção define-se na criação.
  const id = recebido
    ? (
        await db.query<{ id: string }>(
          `insert into arquivo.document (sha256, storage_driver, filename, origin, received_at)
           values ($1, 'seed', $2, 'seed', $3) returning id`,
          [createHash("sha256").update(nome).digest("hex"), `${nome}.pdf`, recebido],
        )
      ).rows[0]!.id
    : await insertDocument(db, `${nome}.pdf`);
  ids[nome] = id;
  const t = await db.query<{ id: string }>(
    "insert into arquivo.archive_text (document_id, title, body) values ($1, $2, $3) returning id",
    [id, title, body],
  );
  return (t.rows[0] as { id: string }).id;
}
async function pedaco(
  nome: string,
  textId: string,
  ordinal: number,
  content: string,
  vetor: number[],
  model = MODELO,
): Promise<void> {
  await db.query(
    `insert into derivados.archive_chunk (document_id, archive_text_id, ordinal, content, model, embedding)
     values ($1, $2, $3, $4, $5, $6::vector)`,
    [ids[nome], textId, ordinal, content, model, `[${vetor.join(",")}]`],
  );
}

beforeAll(async () => {
  tdb = await createMigratedDatabase();
  h = openAppDb(tdb.appUrl);
  db = h.db;
  // Z: 1.º no texto; Y: 2.º no texto; W: sem texto em comum com a pergunta.
  await texto("Z", "Zeta", "alfa alfa alfa alfa alfa");
  await texto("Y", "Ypsilon", "alfa beta beta beta beta beta beta");
  await texto("W", "Omega", "gama delta", "2020-05-05T12:00:00Z");
}, 120_000);
afterAll(async () => {
  await h.pool.end();
  await tdb.drop();
});

describe("search_archive híbrido: texto igual quando não há RAG", () => {
  it("sem embedder, sem pedaços ou com o embedder a falhar a resposta é a de texto", async () => {
    const base = await pesquisar("alfa");
    expect(base.retrieval).toBe("text");
    expect(nomes(base)).toEqual(["Z", "Y"]);
    // Sem pedaços para o modelo: o embedder nem é chamado.
    let chamadas = 0;
    const contador: Embedder = {
      ...stub,
      embed: (t) => {
        chamadas += 1;
        return stub.embed(t, "query");
      },
    };
    expect(await pesquisar("alfa", {}, contador)).toEqual(base);
    expect(chamadas).toBe(0);
  });

  it("um embedder que falha não faz falhar a pesquisa", async () => {
    const zId = (
      await db.query<{ id: string }>("select id from arquivo.archive_text where document_id = $1", [
        ids["Z"],
      ])
    ).rows[0]!.id;
    await pedaco("Z", zId, 0, "Título: Zeta\n\nalfa", [0, 1, 0]);
    const base = await pesquisar("alfa");
    expect(await pesquisar("alfa", {}, avariado)).toEqual(base);
    await db.query("delete from derivados.archive_chunk");
  });
});

describe("search_archive híbrido: RRF", () => {
  beforeAll(async () => {
    const t = async (n: string) =>
      (
        await db.query<{ id: string }>(
          "select id from arquivo.archive_text where document_id = $1",
          [ids[n]],
        )
      ).rows[0]!.id;
    // Distância à pergunta [1,0,0]: Y 0, W perto, Z longe. Y tem um 2.º pedaço longe (conta o melhor).
    await pedaco("Y", await t("Y"), 0, "Título: Ypsilon\n\nsignificado próximo", [1, 0, 0]);
    await pedaco("Y", await t("Y"), 1, "Título: Ypsilon\n\noutro pedaço", [0, 0, 1]);
    await pedaco("W", await t("W"), 0, "Título: Omega\n\nTexto do pedaço de omega", [0.9, 0.1, 0]);
    await pedaco("Z", await t("Z"), 0, "Título: Zeta\n\nlonge", [0, 1, 0]);
    // Outro modelo, outra dimensão: não pode rebentar a distância.
    await pedaco(
      "Z",
      await t("Z"),
      1,
      "Título: Zeta\n\nnoutro modelo",
      [1, 0, 0, 0, 0],
      "outro-5d",
    );
  });

  it("funde os dois rankings: Y (2.º no texto, 1.º nos vetores) passa à frente de Z", async () => {
    const r = await pesquisar("alfa", {}, stub);
    expect(r.retrieval).toBe("hybrid");
    // Y 1/61+1/62, Z 1/61+1/63, W 1/62
    expect(nomes(r)).toEqual(["Y", "Z", "W"]);
    expect(r.count).toBe(3);
  });

  it("o documento que só vem do ramo vetorial traz o pedaço como excerto, sem cabeçalho", async () => {
    const r = await pesquisar("alfa", {}, stub);
    const w = r.results.find((x) => x.id === ids["W"])!;
    expect(w.snippet_source).toBe("pedaço");
    expect(w.snippet).toBe("Texto do pedaço de omega");
    const y = r.results.find((x) => x.id === ids["Y"])!;
    expect(y.snippet_source).toBe("texto");
    expect(y.snippet).toContain("«alfa»");
  });

  it("via: só-vetor dá significado; dos dois ramos ou só do texto dá texto; modo texto dá sempre texto", async () => {
    const r = await pesquisar("alfa", {}, stub);
    const via = (n: string) => r.results.find((x) => x.id === ids[n])!.via;
    expect(via("W")).toBe("significado"); // só o ramo vetorial
    expect(via("Y")).toBe("texto"); // texto e vetor
    expect(via("Z")).toBe("texto"); // texto (com pedaço longe)
    const base = await pesquisar("alfa");
    expect(base.retrieval).toBe("text");
    expect(base.results.length).toBeGreaterThan(0);
    expect(base.results.every((x) => x.via === "texto")).toBe(true);
  });

  it("o limite mantém-se e os filtros aplicam-se aos dois ramos", async () => {
    expect((await pesquisar("alfa", { limit: 2 }, stub)).count).toBe(2);
    expect((await pesquisar("alfa", { to: "2000-01-01" }, stub)).count).toBe(0);
    const r = await pesquisar("alfa", { from: "2021-01-01" }, stub);
    expect(nomes(r)).toEqual(["Y", "Z"]);
    const so = await pesquisar("alfa", { to: "2020-12-31" }, stub);
    expect(nomes(so)).toEqual(["W"]);
  });

  it("termos excluídos com - também excluem no ramo vetorial", async () => {
    const r = await pesquisar("alfa -delta", {}, stub);
    expect(nomes(r)).not.toContain("W");
    expect(r.retrieval).toBe("hybrid");
  });

  it("só conta a versão mais recente do texto: pedaços antigos ficam de fora", async () => {
    const antigo = await texto("V", "Velho", "sem relação nenhuma");
    await pedaco("V", antigo, 0, "Título: Velho\n\npedaço da versão antiga", [1, 0, 0]);
    expect(nomes(await pesquisar("alfa", {}, stub))).toContain("V");
    await db.query(
      "insert into arquivo.archive_text (document_id, title, body, created_at) values ($1, 'Novo', 'texto novo', now() + interval '1 minute')",
      [ids["V"]],
    );
    expect(nomes(await pesquisar("alfa", {}, stub))).not.toContain("V");
  });

  it("sem pedaços para o modelo do embedder a pesquisa fica por texto", async () => {
    const outro: Embedder = { ...stub, model: "modelo-sem-pedacos" };
    const r = await pesquisar("alfa", {}, outro);
    expect(r.retrieval).toBe("text");
    expect(r).toEqual(await pesquisar("alfa"));
  });
});

describe("search_archive híbrido: tempo limite, limiar, origem do excerto", () => {
  const nomesDe = (r: Awaited<ReturnType<typeof pesquisar>>) => nomes(r);

  it("um embedder lento: ao fim do tempo limite a pesquisa fica por texto, sem falhar", async () => {
    const lento: Embedder = {
      ...stub,
      embed: (t, k) => new Promise((r) => setTimeout(() => r(stub.embed(t, k)), 400)),
    };
    const base = await pesquisar("alfa");
    const inicio = Date.now();
    const r = await pesquisar("alfa", {}, lento, { timeoutMs: 50 });
    expect(Date.now() - inicio).toBeLessThan(350);
    expect(r).toEqual(base);
    expect(r.retrieval).toBe("text");
    // com tempo suficiente é híbrida
    expect((await pesquisar("alfa", {}, lento, { timeoutMs: 3000 })).retrieval).toBe("hybrid");
  });

  it("sem nenhum resultado de texto, o ramo vetorial traz documentos (match all, hybrid)", async () => {
    const r = await pesquisar("xyzzy", {}, stub);
    expect(r.retrieval).toBe("hybrid");
    expect(r.match).toBe("all");
    expect(nomesDe(r)).toEqual(expect.arrayContaining(["Y", "W"]));
    expect(r.results.every((x) => x.snippet_source !== "texto")).toBe(true);
  });

  it("o limiar de distância corta os documentos só do ramo vetorial, nunca os do texto", async () => {
    const perto = await pesquisar("xyzzy", {}, stub, { maxDistance: 0.05 });
    expect(nomesDe(perto).sort()).toEqual(["W", "Y"]);
    // Z é do texto e está longe: fica
    const comTexto = await pesquisar("alfa", {}, stub, { maxDistance: 0.05 });
    expect(nomesDe(comTexto)).toEqual(["Y", "Z", "W"]);
  });

  it("hybrid sem resultados regista a pesquisa em sistema.search_miss", async () => {
    const oposto: Embedder = { ...stub, embed: (t) => Promise.resolve(t.map(() => [-1, 0, 0])) };
    const antes = await withClient(tdb.ownerUrl, async (c) =>
      Number((await c.query("select count(*) as n from sistema.search_miss")).rows[0].n),
    );
    const r = await pesquisar("xyzzy", {}, oposto, { maxDistance: 0.5 });
    expect(r.retrieval).toBe("hybrid");
    expect(r.count).toBe(0);
    const depois = await withClient(tdb.ownerUrl, async (c) =>
      Number((await c.query("select count(*) as n from sistema.search_miss")).rows[0].n),
    );
    expect(depois).toBe(antes + 1);
  });

  it("um pedaço que é o resumo da AI mantém a origem: snippet_source resumo, com prefixo", async () => {
    const id = await insertDocument(db, "labs.pdf");
    ids["L"] = id;
    const t = await db.query<{ id: string }>(
      `insert into arquivo.archive_text (document_id, title, summary_pt, body)
       values ($1, 'Análises de rotina', 'Resumo das análises de colesterol e glicemia.', '') returning id`,
      [id],
    );
    await pedaco(
      "L",
      t.rows[0]!.id,
      0,
      "Título: Análises de rotina\nTipo: analises\n\nResumo das análises de colesterol e glicemia.",
      [0.99, 0.01, 0],
    );
    const l = (await pesquisar("xyzzy", {}, stub)).results.find((x) => x.id === id)!;
    expect(l.snippet_source).toBe("resumo");
    expect(l.via).toBe("significado");
    expect(l.snippet).toBe(
      "Resumo (gerado a partir do documento): Resumo das análises de colesterol e glicemia.",
    );
  });

  it("um pedaço só com cabeçalho nunca devolve o cabeçalho: resumo, ou o título", async () => {
    const mk = async (nome: string, resumo: string | null) => {
      const id = await insertDocument(db, `${nome}.pdf`);
      ids[nome] = id;
      const t = await db.query<{ id: string }>(
        `insert into arquivo.archive_text (document_id, title, summary_pt, body)
         values ($1, $2, $3, 'texto') returning id`,
        [id, `Titulo ${nome}`, resumo],
      );
      await pedaco(nome, t.rows[0]!.id, 0, `Título: Titulo ${nome}\nTipo: outro`, [0.98, 0.02, 0]);
      return id;
    };
    const comResumo = await mk("H1", "Resumo do documento H1.");
    const semResumo = await mk("H2", null);
    const r = await pesquisar("xyzzy", {}, stub);
    const a = r.results.find((x) => x.id === comResumo)!;
    expect(a.snippet_source).toBe("resumo");
    expect(a.snippet).toBe("Resumo (gerado a partir do documento): Resumo do documento H1.");
    const b = r.results.find((x) => x.id === semResumo)!;
    expect(b.snippet).toBe("Titulo H2");
    expect(b.snippet).not.toContain("Tipo:");
    expect(a.via).toBe("significado");
    expect(b.via).toBe("significado");
  });

  it("a pergunta para o embedding não leva termos excluídos nem aspas", () => {
    expect(textoParaEmbedding('dor no "joelho direito" -fisioterapia')).toBe(
      "dor no joelho direito",
    );
    expect(textoParaEmbedding("-só")).toBe("-só");
  });
});

describe("search_archive híbrido: via e códigos de erro", () => {
  it("via texto também quando o documento está para lá do top do ramo de texto", async () => {
    // Com um só candidato de texto, Y (que também tem correspondência de texto) fica fora do top;
    // continua a ser uma correspondência de texto e não "significado".
    const r = await pesquisar("alfa", {}, stub, { textCandidates: 1 });
    expect(r.retrieval).toBe("hybrid");
    const y = r.results.find((x) => x.id === ids["Y"])!;
    expect(y.via).toBe("texto");
    expect(y.snippet_source).toBe("texto");
    expect(y.snippet).toContain("«alfa»");
    // W continua a ser só significado
    expect(r.results.find((x) => x.id === ids["W"])?.via).toBe("significado");
  });

  it("resposta vazia do embedder regista um código estável e a pesquisa fica por texto", async () => {
    const vazio: Embedder = { ...stub, embed: () => Promise.resolve([[]]) };
    const espia = vi.spyOn(log, "warn").mockImplementation(() => undefined);
    try {
      const r = await pesquisar("alfa", {}, vazio);
      expect(r.retrieval).toBe("text");
      expect(espia).toHaveBeenCalledWith("archive.search_embed_failed", {
        error_code: "embeddings_bad_response",
      });
    } finally {
      espia.mockRestore();
    }
  });
});
