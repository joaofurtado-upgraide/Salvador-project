// Ferramenta de operador: gera os Atalhos do iPhone (sem token) e junta o script que os assina num Mac.
//   pnpm --filter @health-hub/server shortcuts:build --env staging --url https://dominio
//   pnpm --filter @health-hub/server shortcuts:build --env production --url https://dominio --reminders
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { OperatorError } from "../domain/errors.js";
import { criarAtalhos, type OpcoesAtalhos } from "./definitions.js";
import { toPlistXml } from "./plist.js";

const PASTA = join(import.meta.dirname, "..", "..", "..", "shortcuts");
const SCRIPT = "instalar-no-mac.sh";

export function lerOpcoes(args: string[]): OpcoesAtalhos {
  let v: { env?: string; url?: string; reminders?: boolean };
  try {
    v = parseArgs({
      args,
      options: {
        env: { type: "string" },
        url: { type: "string" },
        reminders: { type: "boolean" },
      },
    }).values;
  } catch {
    throw new OperatorError("Opções aceites: --env, --url e --reminders.");
  }
  if (v.env !== "staging" && v.env !== "production") {
    throw new OperatorError("--env tem de ser staging ou production.");
  }
  const url = URL.parse(v.url ?? "");
  // Só a origem: um caminho, credenciais ou parâmetros a mais ficavam gravados nos Atalhos.
  if (url?.protocol !== "https:" || url.href !== `${url.origin}/`) {
    throw new OperatorError("--url tem de ser só https://dominio, sem caminho.");
  }
  return { ambiente: v.env, url: url.origin, lembretes: v.reminders ?? false };
}

export async function escreverAtalhos(dir: string, opcoes: OpcoesAtalhos): Promise<string[]> {
  await mkdir(dir, { recursive: true });
  const ficheiros: string[] = [];
  for (const a of criarAtalhos(opcoes)) {
    const ficheiro = join(dir, `${a.nome}.shortcut`);
    await writeFile(ficheiro, toPlistXml(a.plist));
    ficheiros.push(ficheiro);
  }
  const script = await readFile(join(PASTA, SCRIPT), "utf8");
  const destino = join(dir, SCRIPT);
  // O bash do Mac não aceita os fins de linha do Windows.
  await writeFile(destino, script.replaceAll("\r\n", "\n"));
  return [...ficheiros, destino];
}

async function main(): Promise<void> {
  const opcoes = lerOpcoes(process.argv.slice(2));
  const ficheiros = await escreverAtalhos(join(PASTA, "dist", opcoes.ambiente), opcoes);
  process.stdout.write(`Criados:\n${ficheiros.join("\n")}\n`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((e: unknown) => {
    process.stderr.write(`${e instanceof OperatorError ? e.message : "Erro inesperado."}\n`);
    process.exit(1);
  });
}
