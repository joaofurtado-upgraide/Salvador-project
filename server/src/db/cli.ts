import { loadConfig } from "../config.js";
import { OperatorError } from "../domain/errors.js";
import { errorCode, log } from "../log.js";
import { migrate, setAppRolePassword } from "./migrate.js";

function exigir(valor: string | undefined, nome: string): string {
  if (!valor) throw new OperatorError(`Falta a variável de ambiente ${nome}.`);
  return valor;
}

async function main(comando: string | undefined): Promise<void> {
  const config = loadConfig();
  switch (comando) {
    case "migrate":
      await migrate(exigir(config.MIGRATION_DATABASE_URL, "MIGRATION_DATABASE_URL"));
      return;
    case "app-role":
      await setAppRolePassword(
        exigir(config.MIGRATION_DATABASE_URL, "MIGRATION_DATABASE_URL"),
        exigir(config.APP_DB_PASSWORD, "APP_DB_PASSWORD"),
      );
      log.info("app_role.updated");
      return;
    default:
      throw new OperatorError("Comando desconhecido. Usar: migrate | app-role");
  }
}

main(process.argv[2]).catch((erro: unknown) => {
  // Terminal do operador: só mensagens nossas (OperatorError); de resto, só o código estável.
  if (erro instanceof OperatorError) process.stderr.write(`${erro.message}\n`);
  log.error("db.cli_failed", { error_code: errorCode(erro) });
  process.exitCode = 1;
});
