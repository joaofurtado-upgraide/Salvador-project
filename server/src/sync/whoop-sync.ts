// Sincronização da Whoop: pede as coleções v2 a um intervalo, arquiva cada página tal como veio,
// normaliza para o dia e aplica a regra de fonte. Idempotente: os mesmos registos dão as mesmas
// linhas (as métricas e os treinos são substituídos por chave; só o arquivo acrescenta).

import type { Config } from "../config.js";
import type { Db } from "../db/db.js";
import { ingestRawSync, upsertWorkouts } from "../domain/ingest-sync.js";
import { addDays, dayToMs, lisbonDay } from "../domain/time.js";
import type { Channel } from "../domain/types.js";
import { getAccessToken } from "../oauth/connections.js";
import { log } from "../log.js";
import { juntarEGravar } from "./merge.js";
import { normalizeWhoop, type RawRecord, type WhoopRecords } from "./normalize-whoop.js";
import {
  createWhoopClient,
  WHOOP_COLLECTIONS,
  type WhoopClient,
  type WhoopCollection,
} from "./whoop.js";

/** Janela de cada execução do job: os últimos 3 dias até agora (recupera falhas e correções). */
export const JANELA_DIAS = 3;
/** Blocos do histórico no setup. */
export const BLOCO_BACKFILL_DIAS = 30;
const MS_DIA = 86_400_000;
const JANELA_TEMPERATURA = 30;

export interface WhoopSyncDeps {
  db: Db;
  config: Config;
  /** Canal da auditoria: `job` no cron, `operator` no backfill. */
  channel?: Channel;
  /** Relógio injetável (testes). */
  now?: () => Date;
  fetch?: typeof fetch;
  /** Espera e relógio do cliente (testes: sem esperas reais). */
  clock?: { now: () => number; sleep: (ms: number) => Promise<void> };
  /**
   * Orçamento de tempo do job: com `true` a sincronização pára entre endpoints e entre páginas e
   * grava o que já tem (idempotente: a janela seguinte repete).
   */
  shouldStop?: () => boolean;
  /** Teto de cada espera de backoff/Retry-After do cliente (o job usa 30 s). */
  maxEsperaMs?: number;
}

export interface SyncSummary {
  pages: number;
  days: number;
  workouts: number;
  skipped: number;
  requests: number;
}

export interface SyncRange {
  from: Date;
  to: Date;
  /** Arquiva também as medidas do corpo (uma vez por dia chega). */
  body?: boolean;
}

function criarCliente(deps: WhoopSyncDeps): WhoopClient {
  const now = deps.now ?? (() => new Date());
  return createWhoopClient({
    ...(deps.config.WHOOP_API_URL ? { baseUrl: deps.config.WHOOP_API_URL } : {}),
    getToken: () => getAccessToken("whoop", { db: deps.db, config: deps.config, now }),
    ...(deps.fetch ? { fetch: deps.fetch } : {}),
    ...(deps.clock ? { now: deps.clock.now, sleep: deps.clock.sleep } : {}),
    ...(deps.maxEsperaMs !== undefined ? { maxEsperaMs: deps.maxEsperaMs } : {}),
  });
}

/** Sincroniza um intervalo. Lança WhoopApiError, OperatorError ou DomainError (ligação). */
export async function syncWhoopRange(
  deps: WhoopSyncDeps,
  range: SyncRange,
  client: WhoopClient = criarCliente(deps),
): Promise<SyncSummary> {
  const { db } = deps;
  const agora = (deps.now ?? (() => new Date()))();
  const ctx = { channel: deps.channel ?? "job", now: agora } as const;
  const intervalo = { start: range.from.toISOString(), end: range.to.toISOString() };
  const registos: WhoopRecords = { cycles: [], recoveries: [], sleeps: [], workouts: [] };
  const destino: Record<WhoopCollection, RawRecord[]> = {
    cycle: registos.cycles,
    recovery: registos.recoveries,
    sleep: registos.sleeps,
    workout: registos.workouts,
  };
  let paginas = 0;
  let parado = false;
  for (const endpoint of Object.keys(WHOOP_COLLECTIONS) as WhoopCollection[]) {
    if (parado || deps.shouldStop?.()) {
      parado = true;
      break;
    }
    for await (const page of client.pages(endpoint, intervalo)) {
      const [rawId] = await ingestRawSync(db, ctx, [
        {
          source: "whoop",
          endpoint,
          range_from: intervalo.start,
          range_to: intervalo.end,
          fetched_at: agora.toISOString(),
          payload: page.raw,
        },
      ]);
      paginas++;
      for (const record of page.records) {
        destino[endpoint].push({ rawId: rawId as number, record });
      }
      if (deps.shouldStop?.()) {
        parado = true;
        break;
      }
    }
  }
  if (range.body && !parado) {
    await ingestRawSync(db, ctx, [
      {
        source: "whoop",
        endpoint: "body_measurement",
        range_from: intervalo.start,
        range_to: intervalo.end,
        fetched_at: agora.toISOString(),
        payload: await client.bodyMeasurement(),
      },
    ]);
    paginas++;
  }

  const de = addDays(lisbonDay(range.from), -(JANELA_TEMPERATURA + 1));
  const ate = addDays(lisbonDay(range.to), 1);
  const anteriores = await db.query<{ day: string; t: string }>(
    `select day::text as day, (source_values->>'whoop') as t from factos.daily_metric
      where metric = 'temperatura_pele_whoop' and day between $1 and $2
        and (source_values->>'whoop') is not null`,
    [de, ate],
  );
  const normalizado = normalizeWhoop(
    registos,
    new Map(anteriores.rows.map((r) => [r.day, Number(r.t)])),
  );

  const linhas = await juntarEGravar(db, ctx, "whoop", normalizado.days);
  const treinos = await upsertWorkouts(db, ctx, normalizado.workouts);
  const resumo: SyncSummary = {
    pages: paginas,
    days: new Set(linhas.map((l) => l.day)).size,
    workouts: treinos,
    skipped: normalizado.skipped,
    requests: client.requestCount(),
  };
  log.info("sync.whoop", { count: resumo.days });
  return resumo;
}

/** Execução do job: os últimos 3 dias até agora. */
export function syncWhoopWindow(
  deps: WhoopSyncDeps,
  opts: { body?: boolean } = {},
): Promise<SyncSummary> {
  const to = (deps.now ?? (() => new Date()))();
  return syncWhoopRange(deps, {
    from: new Date(to.getTime() - JANELA_DIAS * MS_DIA),
    to,
    ...(opts.body ? { body: true } : {}),
  });
}

export interface BackfillProgress {
  chunk: number;
  chunks: number;
  from: string;
  to: string;
  summary: SyncSummary;
}

/**
 * Histórico desde `fromDay` até `fim`, em blocos de 30 dias (o início de cada bloco recua um dia
 * para os registos que atravessam a fronteira ficarem completos). Os blocos correm por ordem: a
 * temperatura de um dia usa os 30 anteriores, já gravados. Partilhado pela Whoop e pela Oura;
 * `sincronizar` recebe a contagem cumulativa de pedidos do cliente partilhado em `requests`.
 */
export async function backfillInChunks(
  fim: Date,
  fromDay: string,
  sincronizar: (range: SyncRange) => Promise<SyncSummary>,
  onProgress?: (p: BackfillProgress) => void,
): Promise<SyncSummary> {
  const inicio = new Date(dayToMs(fromDay));
  const total: SyncSummary = { pages: 0, days: 0, workouts: 0, skipped: 0, requests: 0 };
  const blocos = Math.max(
    1,
    Math.ceil((fim.getTime() - inicio.getTime()) / MS_DIA / BLOCO_BACKFILL_DIAS),
  );
  for (let i = 0; i < blocos; i++) {
    const de = new Date(inicio.getTime() + i * BLOCO_BACKFILL_DIAS * MS_DIA);
    const ate = new Date(Math.min(de.getTime() + BLOCO_BACKFILL_DIAS * MS_DIA, fim.getTime()));
    const s = await sincronizar({
      from: i === 0 ? de : new Date(de.getTime() - MS_DIA),
      to: ate,
      body: i === 0,
    });
    total.pages += s.pages;
    total.days += s.days;
    total.workouts += s.workouts;
    total.skipped += s.skipped;
    total.requests = s.requests; // o cliente é partilhado: a contagem já é cumulativa
    onProgress?.({
      chunk: i + 1,
      chunks: blocos,
      from: de.toISOString(),
      to: ate.toISOString(),
      summary: s,
    });
  }
  return total;
}

export function backfillWhoop(
  deps: WhoopSyncDeps,
  fromDay: string,
  onProgress?: (p: BackfillProgress) => void,
): Promise<SyncSummary> {
  const client = criarCliente(deps);
  return backfillInChunks(
    (deps.now ?? (() => new Date()))(),
    fromDay,
    (range) => syncWhoopRange(deps, range, client),
    onProgress,
  );
}
