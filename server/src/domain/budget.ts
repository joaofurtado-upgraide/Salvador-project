// QR7: nenhuma resposta de leitura passa os 100 000 caracteres de JSON. O limite é garantido
// pelo tamanho serializado e não por um número de linhas: ficam as primeiras linhas (por ordem
// de prioridade) que couberem.

/** Margem sobre os 100 000 caracteres do QR7. */
export const MAX_RESPONSE_CHARS = 90_000;

/**
 * Devolve o maior prefixo de `items` (já por ordem de prioridade) cuja resposta, construída com
 * `build`, cabe no orçamento. Procura binária: o tamanho é monótono no número de linhas.
 */
export function fitToBudget<T>(
  items: readonly T[],
  build: (kept: T[]) => unknown,
  budget: number = MAX_RESPONSE_CHARS,
): { kept: T[]; cut: boolean } {
  const cabe = (n: number): boolean => JSON.stringify(build(items.slice(0, n))).length <= budget;
  if (cabe(items.length)) return { kept: [...items], cut: false };
  let lo = 0;
  let hi = items.length - 1;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (cabe(mid)) lo = mid;
    else hi = mid - 1;
  }
  return { kept: items.slice(0, lo), cut: true };
}
