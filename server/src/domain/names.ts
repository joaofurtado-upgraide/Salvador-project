/** Para comparar nomes sem distinguir maiúsculas, acentos nem espaços repetidos. */
export const normalizarNome = (s: string): string =>
  s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/\s+/g, " ").trim();
