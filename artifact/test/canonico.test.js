import { describe, expect, it } from "vitest";
import { canonicalJson, datasetKey } from "../src/core/canonico.js";
import { calls as callsCarregado, dataset as dsCarregado } from "./ajudas.js";
import { datasetKey as datasetKeyServidor } from "../../server/src/seed/dataset.ts";

const dataset = dsCarregado();
const calls = callsCarregado();

describe("canonicalJson", () => {
  it("ordena as chaves recursivamente e omite undefined", () => {
    expect(canonicalJson({ b: 1, a: { d: [3, { z: 1, y: 2 }], c: undefined } })).toBe(
      '{"a":{"d":[3,{"y":2,"z":1}]},"b":1}',
    );
  });

  it("não deixa espaços e escapa strings como o JSON", () => {
    expect(canonicalJson({ n: 'á"b' })).toBe('{"n":"á\\"b"}');
  });
});

describe("datasetKey (tem de dar o mesmo que o servidor)", () => {
  it("sem argumentos", () => {
    expect(datasetKey("get_today", {})).toBe("get_today|{}");
    expect(datasetKey("get_today")).toBe("get_today|{}");
  });

  it("recria cada chave do dataset a partir dos seus argumentos", () => {
    for (const chave of Object.keys(dataset.responses)) {
      const [tool, args] = [
        chave.slice(0, chave.indexOf("|")),
        chave.slice(chave.indexOf("|") + 1),
      ];
      expect(datasetKey(tool, JSON.parse(args))).toBe(chave);
    }
  });

  it("dá o mesmo resultado que a função do servidor em todas as chamadas", () => {
    const todas = Object.keys(dataset.responses).map((chave) => {
      const i = chave.indexOf("|");
      return [chave.slice(0, i), JSON.parse(chave.slice(i + 1))];
    });
    for (const c of calls.calls.filter((x) => !x.for_each)) todas.push([c.tool, c.args]);
    expect(todas.length).toBeGreaterThan(70);
    for (const [tool, args] of todas) {
      expect(datasetKey(tool, args)).toBe(datasetKeyServidor(tool, args));
    }
  });

  it("cada chamada simples de calls.json tem resposta no dataset", () => {
    for (const c of calls.calls.filter((x) => !x.for_each)) {
      expect(dataset.responses).toHaveProperty([datasetKey(c.tool, c.args)]);
    }
  });
});
