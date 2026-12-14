// Mensagens de validação do zod em português, para todo o servidor (MCP e casos de uso).
// Mensagens próprias (`message` nos esquemas) prevalecem sobre as do locale.
import { z } from "zod";

z.config(z.locales.pt());
