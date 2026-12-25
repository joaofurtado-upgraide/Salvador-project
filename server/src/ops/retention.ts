// Retenção dos backups: 30 diários e 12 mensais. Função pura, para se testar sem bucket.

export const BACKUP_PREFIX = "backups/";
export const KEEP_DAILY = 30;
export const KEEP_MONTHLY = 12;

const CHAVE = /^backups\/(\d{4})\/(\d{2})\/(\d{2})\.dump\.enc$/;

/** `backups/AAAA/MM/DD.dump.enc` para o dia (AAAA-MM-DD, hora de Lisboa). */
export function backupKey(day: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day);
  if (!m) throw new Error("dia inválido");
  return `${BACKUP_PREFIX}${m[1]}/${m[2]}/${m[3]}.dump.enc`;
}

/** Dia (AAAA-MM-DD) de uma chave de backup, ou null se a chave não for nossa. */
export function dayOfKey(key: string): string | null {
  const m = CHAVE.exec(key);
  return m ? `${m[1]}-${m[2]}-${m[3]}` : null;
}

export interface Retention {
  keep: string[];
  remove: string[];
}

/**
 * Regra:
 * - diários: os 30 backups mais recentes;
 * - mensais: o mais antigo de cada mês (normalmente o do dia 1), nos 12 meses mais recentes com backup.
 * Fica a união. Chaves que não seguem o formato nunca são apagadas.
 */
export function selectRetention(
  keys: readonly string[],
  opts: { daily?: number; monthly?: number } = {},
): Retention {
  const daily = opts.daily ?? KEEP_DAILY;
  const monthly = opts.monthly ?? KEEP_MONTHLY;
  const dumps = keys
    .map((key) => ({ key, day: dayOfKey(key) }))
    .filter((d): d is { key: string; day: string } => d.day !== null)
    .sort((a, b) => b.day.localeCompare(a.day));
  const keep = new Set(dumps.slice(0, daily).map((d) => d.key));
  const maisAntigoDoMes = new Map<string, { key: string; day: string }>();
  for (const d of dumps) maisAntigoDoMes.set(d.day.slice(0, 7), d); // percorre do mais novo: fica o mais antigo
  const meses = [...maisAntigoDoMes.keys()].sort().reverse().slice(0, monthly);
  for (const mes of meses) keep.add(maisAntigoDoMes.get(mes)!.key);
  return {
    keep: dumps.filter((d) => keep.has(d.key)).map((d) => d.key),
    remove: dumps.filter((d) => !keep.has(d.key)).map((d) => d.key),
  };
}
