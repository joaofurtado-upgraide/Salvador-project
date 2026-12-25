// Sincronização da Oura: pede as coleções v2 a um intervalo de dias, arquiva cada página tal como
// veio, normaliza para o dia e aplica a regra de fonte (com o valor da Whoop já gravado). Idempotente:
// os mesmos registos dão as mesmas linhas (as métricas e os treinos são substituídos por chave).

import { ingestRawSync, upsertWorkouts } from "../domain/ingest-sync.js";
import { addDays, lisbonDay } from "../domain/time.js";
import { getAccessToken } from "../oauth/connections.js";
import { log } from "../log.js";
import { juntarEGravar } from "./merge.js";
import type { RawRecord } from "./normalize-whoop.js";
import { normalizeOura, type OuraRecords } from "./normalize-oura.js";
import {
  createOuraClient,
  OURA_COLLECTIONS,
  type OuraClient,
  type OuraCollection,
} from "./oura.js";
import {
  backfillInChunks,
  JANELA_DIAS,
  type BackfillProgress,
  type SyncRange,
  type SyncSummary,
  type WhoopSyncDeps,
} from "./whoop-sync.js";

const MS_DIA = 86_400_000;

/** As mesmas dependências da Whoop (config, db, canal, relógios). */
export type OuraSyncDeps = WhoopSyncDeps;

function criarCliente(deps: OuraSyncDeps): OuraClient {
  const now = deps.now ?? (() => new Date());
  return createOuraClient({
    ...(deps.config.OURA_API_URL ? { baseUrl: deps.config.OURA_API_URL } : {}),
    getToken: () => getAccessToken("oura", { db: deps.db, config: deps.config, now }),
    ...(deps.fetch ? { fetch: deps.fetch } : {}),
    ...(deps.clock ? { now: deps.clock.now, sleep: deps.clock.sleep } : {}),
    ...(deps.maxEsperaMs !== undefined ? { maxEsperaMs: deps.maxEsperaMs } : {}),
  });
}

/**
 * Sincroniza um intervalo. Os dias são de Lisboa. O `end_date` pede-se sempre com o dia SEGUINTE ao
 * último que interessa: não se sabe se a Oura o trata como inclusivo (ADR 0004, a confirmar no
 * primeiro uso real) e assim o dia de hoje entra nas duas hipóteses.
 * Lança OuraApiError, OperatorError ou DomainError (ligação).
 */
export async function syncOuraRange(
  deps: OuraSyncDeps,
  range: SyncRange,
  client: OuraClient = criarCliente(deps),
): Promise<SyncSummary> {
  const { db } = deps;
  const agora = (deps.now ?? (() => new Date()))();
  const ctx = { channel: deps.channel ?? "job", now: agora } as const;
  const dias = { start: lisbonDay(range.from), end: addDays(lisbonDay(range.to), 1) };
  const registos: Record<OuraCollection, RawRecord[]> = {
    sleep: [],
    daily_sleep: [],
    daily_readiness: [],
    daily_spo2: [],
    daily_activity: [],
    daily_stress: [], // só arquivado: não há métrica
    workout: [],
  };
  let paginas = 0;
  let parado = false;
  for (const endpoint of Object.keys(OURA_COLLECTIONS) as OuraCollection[]) {
    if (parado || deps.shouldStop?.()) break;
    for await (const page of client.pages(endpoint, dias)) {
      const [rawId] = await ingestRawSync(db, ctx, [
        {
          source: "oura",
          endpoint,
          range_from: range.from.toISOString(),
          range_to: range.to.toISOString(),
          fetched_at: agora.toISOString(),
          payload: page.raw,
        },
      ]);
      paginas++;
      for (const record of page.records) {
        registos[endpoint].push({ rawId: rawId as number, record });
      }
      if (deps.shouldStop?.()) {
        parado = true;
        break;
      }
    }
  }
  const normalizado = normalizeOura({
    sleeps: registos.sleep,
    dailySleep: registos.daily_sleep,
    dailyReadiness: registos.daily_readiness,
    dailySpo2: registos.daily_spo2,
    dailyActivity: registos.daily_activity,
    workouts: registos.workout,
  } satisfies OuraRecords);

  const linhas = await juntarEGravar(db, ctx, "oura", normalizado.days);
  const treinos = await upsertWorkouts(db, ctx, normalizado.workouts, "oura");
  const resumo: SyncSummary = {
    pages: paginas,
    days: new Set(linhas.map((l) => l.day)).size,
    workouts: treinos,
    skipped: normalizado.skipped,
    requests: client.requestCount(),
  };
  log.info("sync.oura", { count: resumo.days });
  return resumo;
}

/** Execução do job: os últimos 3 dias até agora. */
export function syncOuraWindow(deps: OuraSyncDeps): Promise<SyncSummary> {
  const to = (deps.now ?? (() => new Date()))();
  return syncOuraRange(deps, { from: new Date(to.getTime() - JANELA_DIAS * MS_DIA), to });
}

/** Histórico desde `fromDay` até agora, em blocos de 30 dias (como na Whoop). */
export function backfillOura(
  deps: OuraSyncDeps,
  fromDay: string,
  onProgress?: (p: BackfillProgress) => void,
): Promise<SyncSummary> {
  const client = criarCliente(deps);
  return backfillInChunks(
    (deps.now ?? (() => new Date()))(),
    fromDay,
    (range) => syncOuraRange(deps, range, client),
    onProgress,
  );
}
