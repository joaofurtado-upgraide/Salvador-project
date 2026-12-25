// Suplementos: tomas da semana em grelha (suplemento × dia) a partir de get_intakes.

/**
 * Matriz por bloco: linhas = suplementos, colunas = os dias da janela. Células sem toma esperada
 * ficam `null` (o suplemento não era para ser tomado nesse dia).
 */
export function grelhaSemanal(intakes) {
  const dias = intakes.days.map((d) => d.day);
  const blocos = new Map();
  intakes.days.forEach((d, col) => {
    for (const b of d.blocks) {
      if (!blocos.has(b.key)) {
        blocos.set(b.key, { key: b.key, label: b.label, time: b.time, linhas: new Map() });
      }
      const bloco = blocos.get(b.key);
      for (const s of b.supplements) {
        if (!bloco.linhas.has(s.name)) bloco.linhas.set(s.name, new Array(dias.length).fill(null));
        bloco.linhas.get(s.name)[col] = s.status;
      }
    }
  });
  const ordem = ["manha", "almoco", "jantar", "noite"];
  const lista = [...blocos.values()].sort((a, b) => ordem.indexOf(a.key) - ordem.indexOf(b.key));
  return {
    dias,
    blocos: lista.map((b) => ({
      key: b.key,
      label: b.label,
      time: b.time,
      linhas: [...b.linhas].map(([nome, celulas]) => ({ nome, celulas })),
    })),
  };
}

/** Estado de hoje de cada suplemento (por nome), a partir do get_intakes de um só dia. */
export function estadoDeHoje(intakesDia) {
  const mapa = new Map();
  const dia = intakesDia.days[intakesDia.days.length - 1];
  if (!dia) return mapa;
  for (const b of dia.blocks) for (const s of b.supplements) mapa.set(s.name, s.status);
  return mapa;
}

/** Mudanças por ordem, as mais recentes primeiro. */
export function historicoMudancas(changes) {
  return [...changes.changes].sort(
    (a, b) =>
      b.effective_date.localeCompare(a.effective_date) ||
      b.recorded_at.localeCompare(a.recorded_at),
  );
}
