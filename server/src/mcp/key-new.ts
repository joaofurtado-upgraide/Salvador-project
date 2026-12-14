// Ferramenta de operador: gera uma chave do conector e o hash a guardar em MCP_API_KEY_SHA256.
// Usa process.stdout.write (não console) e nunca regista a chave no logger.
import { createHash, randomBytes } from "node:crypto";

const key = `hh_mcp_${randomBytes(32).toString("base64url")}`;
const sha256 = createHash("sha256").update(key).digest("hex");

process.stdout.write(
  `Chave (guardar no cofre e configurar no Claude, não fica registada em lado nenhum):\n${key}\n\n` +
    `MCP_API_KEY_SHA256 (variável de ambiente do serviço api):\n${sha256}\n`,
);
