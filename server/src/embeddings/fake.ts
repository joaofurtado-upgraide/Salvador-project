// Embedder falso para testes: saco de palavras e bigramas com hashing, determinístico e sem rede.
// Duas frases com palavras em comum ficam próximas (cosseno mais alto).
import { createHash } from "node:crypto";
import { l2normalize, type EmbedKind, type Embedder } from "./embedder.js";

export const FAKE_DIMENSIONS = 256;
export const FAKE_MODEL = "fake-hash-256";

/** Minúsculas, sem acentos, só letras e dígitos. */
export function fakeTokens(texto: string): string[] {
  return texto
    .normalize("NFD")
    .replace(/\p{M}+/gu, "")
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((t) => t.length > 0);
}

function bucket(termo: string): number {
  return createHash("sha256").update(termo).digest().readUInt32BE(0) % FAKE_DIMENSIONS;
}

export function fakeVector(texto: string): number[] {
  const v = new Array<number>(FAKE_DIMENSIONS).fill(0);
  const tokens = fakeTokens(texto);
  tokens.forEach((t, i) => {
    v[bucket(`1:${t}`)]! += 1;
    const seguinte = tokens[i + 1];
    if (seguinte !== undefined) v[bucket(`2:${t} ${seguinte}`)]! += 1;
  });
  return l2normalize(v);
}

export class FakeEmbedder implements Embedder {
  readonly model = FAKE_MODEL;
  readonly dimensions = FAKE_DIMENSIONS;
  readonly info = { model: FAKE_MODEL };
  /** Cada chamada fica registada (para os testes verem lotes e tipos). */
  readonly calls: { count: number; kind: EmbedKind }[] = [];

  embed(texts: string[], kind: EmbedKind): Promise<number[][]> {
    this.calls.push({ count: texts.length, kind });
    return Promise.resolve(texts.map(fakeVector));
  }
}
