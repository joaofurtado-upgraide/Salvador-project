// Registo de ferramentas: única forma de declarar uma ferramenta MCP (QR2).
// Leitura => readOnlyHint true e destructiveHint false (ADR 0009, medida 1c).
// Escrita => readOnlyHint false e destructiveHint true, salvo `destructiveHint: false` explícito
// (só o build_dossier: grava um derivado regenerável, ADR 0009, medida 1e).
import type {
  McpServer,
  StandardSchemaWithJSON,
  ToolAnnotations,
} from "@modelcontextprotocol/server";
import type { z } from "zod";
import type { Db } from "../db/db.js";
import { DomainError } from "../domain/errors.js";
import type { OnDocumentStored } from "../domain/originals.js";
import { log } from "../log.js";
import type { SearchDeps } from "../domain/archive.js";
import type { OriginalStore } from "../store/original-store.js";

export type ToolPhase = "demo" | "v1";

export interface ToolDeps {
  db: Db;
  /** Relógio injetável (testes); por omissão, o instante atual. "Hoje" calcula-se em Lisboa. */
  now?: () => Date;
  /** Armazenamento dos originais (construído uma vez, na api). */
  store?: OriginalStore | undefined;
  /** Pesquisa por significado (embedder, tempo limite, limiar); só com RAG_ENABLED=true. */
  rag?: SearchDeps | undefined;
  /** Gancho "documento guardado" (a leitura liga-se aqui). */
  onDocumentStored?: OnDocumentStored | undefined;
  /** `OURA_ENABLED`: com false, o `get_status` diz "Oura desligada". Omissão: ligada. */
  ouraEnabled?: boolean | undefined;
  /** Dossiê (E6): chave da ligação assinada (DOSSIER_LINK_KEY) e base pública da api. Sem chave, build_dossier recusa. */
  dossier?: { linkKey: string | undefined; baseUrl: string | undefined } | undefined;
}

export function toolNow(deps: ToolDeps): Date {
  return deps.now ? deps.now() : new Date();
}

interface ToolDefBase<I extends z.ZodType, O extends z.ZodType> {
  /** Nome em inglês snake_case. */
  name: string;
  /** Título em português. */
  title: string;
  /** Descrição em português. */
  description: string;
  phase: ToolPhase;
  inputSchema: I;
  /**
   * Esquema JSON anunciado ao cliente, se o do zod não servir. A API do Claude exige que a raiz
   * seja `type: "object"`, o que uma união discriminada não cumpre.
   */
  advertisedInputSchema?: z.ZodType;
  outputSchema: O;
  /**
   * Recebe a entrada tal como chegou (a validação é do caso de uso, para devolver mensagens
   * em português e auditar rejeições) e devolve o objeto de `structuredContent`.
   */
  handler: (input: z.input<I>, deps: ToolDeps) => Promise<z.input<O>>;
}

export type ReadToolDef<I extends z.ZodType, O extends z.ZodType> = ToolDefBase<I, O>;
export type WriteToolDef<I extends z.ZodType, O extends z.ZodType> = ToolDefBase<I, O> & {
  idempotentHint: boolean;
  /** Só para escritas que gravam um derivado regenerável (build_dossier). Omissão: true. */
  destructiveHint?: boolean;
};

export interface DefinedTool {
  name: string;
  title: string;
  phase: ToolPhase;
  annotations: ToolAnnotations;
  register(server: McpServer, deps: ToolDeps): void;
}

/**
 * O SDK valida a entrada antes do handler, com mensagens em inglês. Aqui só anunciamos o
 * esquema JSON; a validação a sério (em português) fica no caso de uso.
 */
function anunciarSemValidar(
  nome: string,
  schema: z.ZodType,
  anunciado?: z.ZodType,
): StandardSchemaWithJSON {
  const jsonSchema = (anunciado ?? schema)["~standard"].jsonSchema;
  if (jsonSchema.input({ target: "draft-2020-12" })["type"] !== "object") {
    throw new Error(`O esquema de entrada de ${nome} tem de ter type "object" na raiz.`);
  }
  return {
    "~standard": {
      version: 1,
      vendor: "health-hub",
      validate: (valor: unknown) => ({ value: valor }),
      jsonSchema,
    },
  };
}

function erro(texto: string) {
  return { isError: true as const, content: [{ type: "text" as const, text: texto }] };
}

function definir<I extends z.ZodType, O extends z.ZodType>(
  def: ToolDefBase<I, O>,
  annotations: ToolAnnotations,
): DefinedTool {
  return {
    name: def.name,
    title: def.title,
    phase: def.phase,
    annotations,
    register(server, deps) {
      server.registerTool(
        def.name,
        {
          title: def.title,
          description: def.description,
          inputSchema: anunciarSemValidar(def.name, def.inputSchema, def.advertisedInputSchema),
          outputSchema: def.outputSchema as unknown as StandardSchemaWithJSON,
          annotations,
        },
        async (args: unknown) => {
          const inicio = Date.now();
          const fim = (result: "ok" | "error") =>
            log.info("tool.call", { tool: def.name, result, duration_ms: Date.now() - inicio });
          try {
            const saida = await def.handler(args as z.input<I>, deps);
            fim("ok");
            return {
              structuredContent: saida as Record<string, unknown>,
              content: [{ type: "text" as const, text: JSON.stringify(saida) }],
            };
          } catch (e) {
            fim("error");
            if (e instanceof DomainError) return erro(e.message);
            // Nunca devolver nem registar detalhes internos: podem conter dados de saúde.
            log.error("tool.failed", { tool: def.name, error_code: "internal" });
            return erro("Ocorreu um erro interno. Tenta outra vez dentro de instantes.");
          }
        },
      );
    },
  };
}

export function defineReadTool<I extends z.ZodType, O extends z.ZodType>(
  def: ReadToolDef<I, O>,
): DefinedTool {
  return definir(def, { readOnlyHint: true, destructiveHint: false, openWorldHint: false });
}

export function defineWriteTool<I extends z.ZodType, O extends z.ZodType>(
  def: WriteToolDef<I, O>,
): DefinedTool {
  return definir(def, {
    readOnlyHint: false,
    destructiveHint: def.destructiveHint ?? true,
    idempotentHint: def.idempotentHint,
    openWorldHint: false,
  });
}
