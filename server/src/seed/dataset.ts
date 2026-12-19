// Dataset embutido para a UI (E7): respostas reais das ferramentas de leitura sobre o seed
// com âncora fixa, gravadas em `artifact/data/dataset.json`. Só dados gerados (QR3).

import { createHash, randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { loadConfig } from "../config.js";
import type { Db } from "../db/db.js";
import { createApp } from "../http/app.js";
import { generate, GENERATOR_VERSION } from "./generate.js";
import { saveDailyInsight } from "../domain/insights.js";
import { touchJobsHeartbeat } from "../domain/jobs.js";
import { loadSeed } from "./load.js";

export const DATASET_SEED = "health-hub-staging";
export const DATASET_ANCHOR = "2026-12-14";
/** 12:00 em Lisboa no dia âncora (dezembro: UTC+0). */
export const DATASET_NOW = new Date("2026-12-14T12:00:00.000Z");

const AQUI = dirname(fileURLToPath(import.meta.url));
export const CALLS_PATH = resolve(AQUI, "../../../artifact/data/calls.json");
export const DATASET_PATH = resolve(AQUI, "../../../artifact/data/dataset.json");

export interface CallSpec {
  tool: string;
  args: Record<string, unknown>;
  /** Expande a chamada: uma por valor (de `pick`) das linhas de `path` da resposta de `call`. */
  for_each?: {
    call: { tool: string; args: Record<string, unknown> };
    path: string;
    pick: string;
    arg: string;
    only_repeated?: boolean;
  };
}

export interface CallsFile {
  anchor: string;
  seed: string;
  calls: CallSpec[];
}

export interface Dataset {
  generator_version: string;
  anchor: string;
  responses: Record<string, unknown>;
}

/** JSON canónico: chaves ordenadas recursivamente, sem espaços. */
export function canonicalJson(v: unknown): string {
  if (v === null || typeof v !== "object") return JSON.stringify(v);
  if (Array.isArray(v)) return `[${v.map(canonicalJson).join(",")}]`;
  const o = v as Record<string, unknown>;
  const partes = Object.keys(o)
    .filter((k) => o[k] !== undefined)
    .sort()
    .map((k) => `${JSON.stringify(k)}:${canonicalJson(o[k])}`);
  return `{${partes.join(",")}}`;
}

/** Chave de uma resposta: `<ferramenta>|<argumentos em JSON canónico>`. */
export function datasetKey(tool: string, args: Record<string, unknown>): string {
  return `${tool}|${canonicalJson(args)}`;
}

export async function readCalls(path: string = CALLS_PATH): Promise<CallsFile> {
  return JSON.parse(await readFile(path, "utf8")) as CallsFile;
}

type Chamar = (tool: string, args: Record<string, unknown>) => Promise<unknown>;

function criarChamador(db: Db): Chamar {
  const key = `hh_mcp_${randomBytes(32).toString("base64url")}`;
  const sha256 = createHash("sha256").update(key).digest("hex");
  const app = createApp({
    config: loadConfig({ NODE_ENV: "test", MCP_API_KEY_SHA256: sha256 }),
    db,
    now: () => DATASET_NOW,
  });
  let id = 0;
  return async (tool, args) => {
    const res = await app.request("/mcp", {
      method: "POST",
      headers: {
        Host: "localhost",
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
        Authorization: `Bearer ${key}`,
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: ++id,
        method: "tools/call",
        params: { name: tool, arguments: args },
      }),
    });
    const texto = await res.text();
    const linhas = res.headers.get("content-type")?.includes("text/event-stream")
      ? texto
          .split("\n")
          .filter((l) => l.startsWith("data:"))
          .map((l) => l.slice(5).trim())
      : [texto];
    const corpo = JSON.parse(linhas.filter((l) => l.length > 0).at(-1) ?? "null") as {
      result?: { isError?: boolean; structuredContent?: unknown };
    } | null;
    const r = corpo?.result;
    if (!r || r.isError === true || r.structuredContent === undefined) {
      throw new Error(`A chamada ${tool} falhou (dataset).`);
    }
    return r.structuredContent;
  };
}

function lerCaminho(v: unknown, path: string): unknown[] {
  let atual: unknown = v;
  for (const p of path.split(".")) atual = (atual as Record<string, unknown>)[p];
  return Array.isArray(atual) ? atual : [];
}

/**
 * Campos que a base ainda preenche com now() (perfil, histórico de suplementos): não dá para
 * injetar o relógio nesses casos de uso sem os mudar, por isso fixam-se em DATASET_NOW.
 * As notas já usam ctx.now (o seed recebe DATASET_NOW).
 */
const CAMPOS_RELOGIO = new Set(["updated_at", "recorded_at", "created_at", "generated_at"]);

function fixarRelogio(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(fixarRelogio);
  if (v === null || typeof v !== "object") return v;
  return Object.fromEntries(
    Object.entries(v as Record<string, unknown>).map(([k, x]) => [
      k,
      CAMPOS_RELOGIO.has(k) && typeof x === "string" ? DATASET_NOW.toISOString() : fixarRelogio(x),
    ]),
  );
}

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g;

/**
 * Os ids (uuid) são aleatórios em cada base: troca-os por ids estáveis, pela ordem da
 * primeira aparição, para o ficheiro ser idêntico em cada geração. Aplica-se a chaves e valores.
 */
function estabilizarIds(responses: Array<[string, unknown]>): Record<string, unknown> {
  const mapa = new Map<string, string>();
  const trocar = (s: string): string =>
    s.replace(UUID, (u) => {
      let n = mapa.get(u);
      if (!n) {
        n = `00000000-0000-4000-8000-${String(mapa.size + 1).padStart(12, "0")}`;
        mapa.set(u, n);
      }
      return n;
    });
  const out: Record<string, unknown> = {};
  for (const [k, v] of responses) {
    const chave = trocar(k);
    // A chave canónica tem de continuar ordenada depois da troca: recalcula-se pelas partes.
    const i = chave.indexOf("|");
    const args = JSON.parse(chave.slice(i + 1)) as Record<string, unknown>;
    out[datasetKey(chave.slice(0, i), args)] = JSON.parse(trocar(JSON.stringify(fixarRelogio(v))));
  }
  // As chamadas por id seguem a ordem (aleatória) da base: ordenar as chaves fixa o ficheiro.
  return Object.fromEntries(Object.entries(out).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
}

/**
 * Frase do dia fixa e descritiva para o dia âncora (sem chamar a AI): a demo tem de mostrar
 * uma frase. Guarda-se em derivados pelo caso de uso, com modelo e prompt "demo".
 */
async function gravarFraseDemo(db: Db, dia: string): Promise<void> {
  await saveDailyInsight(
    db,
    { channel: "seed", now: DATASET_NOW },
    {
      day: dia,
      sentence:
        "A HRV desceu três dias seguidos, de 65,8 ms para 58,3 ms, desde que o magnésio passou da noite para o almoço a 11 de dezembro.",
      per_metric: {
        hrv: "A HRV foi de 65,8 ms a 11 de dezembro para 58,3 ms a 14, três descidas seguidas desde a mudança do magnésio.",
        whoop_recovery: "O Recovery do Whoop está em 64 %, abaixo da média de 30 dias.",
        sono_duracao:
          "O sono médio dos últimos 7 dias foi de 7 h 7 min, acima dos 30 dias anteriores.",
        fc_repouso: "A frequência cardíaca em repouso manteve-se à volta de 52 bpm.",
      },
      model: "demo",
      prompt_version: "demo",
    },
  );
}

/**
 * Carrega o seed (âncora fixa) na base e chama cada ferramenta de calls.json pelo servidor MCP
 * em memória. A base tem de estar migrada e vazia (ou já com este seed).
 */
export async function buildDataset(db: Db, calls?: CallsFile): Promise<Dataset> {
  const ficheiro = calls ?? (await readCalls());
  await loadSeed(db, generate({ seed: ficheiro.seed, anchorDate: ficheiro.anchor }), DATASET_NOW);
  await gravarFraseDemo(db, ficheiro.anchor);
  // A demo mostra o cron como vivo: sem batimento, o get_status diria "parado" e o Hoje avisaria.
  await touchJobsHeartbeat(db, { channel: "seed", now: DATASET_NOW }, DATASET_NOW);
  const chamar = criarChamador(db);
  const respostas: Array<[string, unknown]> = [];
  const vistas = new Set<string>();
  const chamarUma = async (tool: string, args: Record<string, unknown>): Promise<unknown> => {
    const r = await chamar(tool, args);
    const k = datasetKey(tool, args);
    if (!vistas.has(k)) {
      vistas.add(k);
      respostas.push([k, r]);
    }
    return r;
  };

  for (const c of ficheiro.calls) {
    if (!c.for_each) {
      await chamarUma(c.tool, c.args);
      continue;
    }
    const f = c.for_each;
    const base = await chamar(f.call.tool, f.call.args);
    const valores = lerCaminho(base, f.path).map((l) => (l as Record<string, unknown>)[f.pick]);
    const contagem = new Map<unknown, number>();
    for (const v of valores) contagem.set(v, (contagem.get(v) ?? 0) + 1);
    const escolhidos = [...contagem].filter(([, n]) => !f.only_repeated || n > 1).map(([v]) => v);
    for (const v of escolhidos) await chamarUma(c.tool, { ...c.args, [f.arg]: v });
  }
  return {
    generator_version: GENERATOR_VERSION,
    anchor: ficheiro.anchor,
    responses: estabilizarIds(respostas),
  };
}

export function serializeDataset(d: Dataset): string {
  return `${JSON.stringify(d)}\n`;
}
