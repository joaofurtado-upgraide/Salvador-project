// Chave das respostas do dataset embutido. Tem de dar exatamente o mesmo resultado que
// `canonicalJson` / `datasetKey` em server/src/seed/dataset.ts (há um teste que o confirma).

/** JSON canónico: chaves ordenadas recursivamente, sem espaços, chaves `undefined` omitidas. */
export function canonicalJson(v) {
  if (v === null || typeof v !== "object") return JSON.stringify(v);
  if (Array.isArray(v)) return `[${v.map(canonicalJson).join(",")}]`;
  const partes = Object.keys(v)
    .filter((k) => v[k] !== undefined)
    .sort()
    .map((k) => `${JSON.stringify(k)}:${canonicalJson(v[k])}`);
  return `{${partes.join(",")}}`;
}

/** Chave de uma resposta: `<ferramenta>|<argumentos em JSON canónico>`. */
export function datasetKey(tool, args) {
  return `${tool}|${canonicalJson(args ?? {})}`;
}
