// Frase curta em português para uma linha de factos.supplement_change (marcadores dos gráficos,
// histórico de suplementos). Função pura: as etiquetas dos blocos vêm de factos.supplement_block.

export interface SupplementChangeRow {
  /** Nome do suplemento (pode trazer o detalhe entre parênteses, que se omite). */
  supplement: string;
  change_type: "start" | "dose" | "time" | "form" | "food" | "reminder" | "stop" | "resume";
  field: string | null;
  before: Record<string, unknown> | null;
  after: Record<string, unknown> | null;
}

const CAMPO_POR_TIPO: Partial<Record<SupplementChangeRow["change_type"], string>> = {
  dose: "dose",
  time: "block",
  form: "form",
  food: "with_food",
  reminder: "reminder_delay_min",
};

function texto(v: unknown, blocos: ReadonlyMap<string, string>, campo: string): string | null {
  if (campo === "with_food") {
    return v === true ? "com comida" : v === false ? "sem comida" : null;
  }
  if (campo === "reminder_delay_min") return typeof v === "number" ? `lembrete ${v} min` : null;
  if (typeof v !== "string" || v === "") return null;
  return campo === "block" ? (blocos.get(v) ?? v).toLowerCase() : v;
}

/** `blocos`: chave do bloco -> label_pt (por exemplo, noite -> "Noite"). */
export function summarizeSupplementChange(
  row: SupplementChangeRow,
  blocos: ReadonlyMap<string, string>,
): string {
  const nome = row.supplement.replace(/\s*\(.*\)\s*$/, "");
  switch (row.change_type) {
    case "start":
      return `${nome}: início`;
    case "stop":
      return `${nome}: parado`;
    case "resume":
      return `${nome}: retomado`;
    default: {
      const campo = row.field ?? CAMPO_POR_TIPO[row.change_type] ?? "";
      const antes = texto(row.before?.[campo], blocos, campo);
      const depois = texto(row.after?.[campo], blocos, campo);
      if (antes && depois) return `${nome}: ${antes} → ${depois}`;
      if (depois) return `${nome}: ${depois}`;
      const alterado = {
        dose: "dose alterada",
        time: "horário alterado",
        form: "forma alterada",
        food: "comida alterada",
        reminder: "lembrete alterado",
      };
      return `${nome}: ${alterado[row.change_type]}`;
    }
  }
}
