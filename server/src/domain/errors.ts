export type DomainErrorCode = "VALIDATION" | "DUPLICATE" | "NOT_FOUND" | "INVALID_STATE";

/** Erro de domínio: a mensagem é em português e pode ser mostrada ao utilizador. */
export class DomainError extends Error {
  readonly code: DomainErrorCode;
  constructor(code: DomainErrorCode, message: string) {
    super(message);
    this.name = "DomainError";
    this.code = code;
  }
}

/**
 * Erro de operador (configuração, linha de comandos, carga do seed): a mensagem é em português,
 * nunca leva dados de saúde e pode ser escrita no terminal de quem corre o comando.
 */
export class OperatorError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "OperatorError";
  }
}
