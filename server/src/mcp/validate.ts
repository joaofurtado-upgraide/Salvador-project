// Validação da entrada das ferramentas de leitura, com mensagens em português.
import type { z } from "zod";
import "../domain/zod-locale.js";
import { DomainError } from "../domain/errors.js";

/**
 * Valida `input` com `schema`. Em caso de erro lança `DomainError('VALIDATION')` com os campos
 * em erro e o motivo, nunca os valores recebidos (podem ser dados de saúde).
 */
export function parseOrDomainError<S extends z.ZodType>(schema: S, input: unknown): z.output<S> {
  const r = schema.safeParse(input);
  if (r.success) return r.data;
  const partes = r.error.issues.map((i) => {
    // Chaves desconhecidas vêm no `keys` do issue: nomeá-las é seguro, os valores não.
    const keys = i.code === "unrecognized_keys" ? i.keys.join(", ") : "";
    const campo = keys || i.path.join(".");
    return `${campo ? `${campo}: ` : ""}${i.message}`;
  });
  throw new DomainError("VALIDATION", `Dados inválidos. ${partes.join("; ")}`);
}
