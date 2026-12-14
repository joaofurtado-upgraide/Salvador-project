// O que há para tomar agora (S3/S4). Função pura: o servidor decide tudo (atrasos dos lembretes,
// agrupamento, identificadores) e o Atalho do iPhone só mostra o resultado.

export interface DueBlock {
  key: string;
  label: string;
  /** Hora do bloco, em minutos desde a meia-noite local. */
  minutes: number;
}

export interface DueSupplement {
  id: string;
  name: string;
  dose: string;
  block: string;
  reminder_delay_min: number;
}

export interface DueIntake {
  supplement_id: string;
  block: string;
  status: string;
}

export interface DuePrompt {
  prompt_id: string;
  block: string;
  source: "auto" | "manual";
  issued_at: Date;
  /** Hora local (0 a 23) a que o aviso foi emitido. */
  issued_hour: number;
  answer: "taken" | "not_taken" | null;
  supplement_ids: string[];
}

export interface DueInput {
  /** Instante do servidor. */
  now: Date;
  /** Dia local (YYYY-MM-DD). */
  localDate: string;
  /** Minutos locais desde a meia-noite. */
  localMinutes: number;
  blocks: DueBlock[];
  /** Versões válidas em `localDate` (um suplemento parado ou ainda não iniciado não vem aqui). */
  supplements: DueSupplement[];
  /** Tomas do dia. */
  intakes: DueIntake[];
  /** Avisos emitidos no dia. */
  prompts: DuePrompt[];
  source: "auto" | "manual";
}

export interface DueGroup {
  prompt_id: string;
  block: string;
  message: string;
  items: Array<{ supplement_id: string; name: string; dose: string }>;
  /** Menor atraso de lembrete dos suplementos do aviso, em minutos. */
  reminder_delay_min: number;
}

const dois = (n: number): string => String(n).padStart(2, "0");

/**
 * Regras:
 * - Pendente: a hora do bloco já passou e não há toma `taken` nesse dia e bloco.
 * - `manual`: todos os pendentes, sem olhar para atrasos nem dividir o bloco.
 * - `auto`: um suplemento só entra se nunca esteve num aviso `auto` hoje, ou se o último aviso
 *   `auto` que o incluiu (respondido "não tomei" ou sem resposta) foi emitido há pelo menos
 *   `reminder_delay_min`. O atraso conta desde o início da hora do aviso (o Atalho corre de hora
 *   a hora, por isso medir desde o minuto exato adiaria tudo para a hora seguinte). Se esse aviso
 *   é da hora atual e ainda não foi respondido, o suplemento volta no mesmo aviso (mesmo
 *   `prompt_id`): o iPhone e o iPad, ou uma repetição, veem o mesmo aviso.
 * - Dentro de um bloco, pendentes com atrasos diferentes saem em avisos separados, com o sufixo
 *   `.r<atraso>` no `prompt_id`.
 */
export function computeDue(input: DueInput): DueGroup[] {
  const { localDate, localMinutes, source } = input;
  const hora = Math.floor(localMinutes / 60);
  const prefixo = source === "manual" ? "m" : "h";
  const tomados = new Set(
    input.intakes.filter((i) => i.status === "taken").map((i) => `${i.supplement_id}|${i.block}`),
  );
  const avisosAuto = input.prompts
    .filter((p) => p.source === "auto")
    .sort((a, b) => a.issued_at.getTime() - b.issued_at.getTime());

  function elegivel(s: DueSupplement): boolean {
    if (source === "manual") return true;
    const ultimo = avisosAuto.filter((p) => p.supplement_ids.includes(s.id)).at(-1);
    if (!ultimo) return true;
    if (ultimo.issued_hour === hora) return ultimo.answer === null;
    return localMinutes >= ultimo.issued_hour * 60 + s.reminder_delay_min;
  }

  const grupos: DueGroup[] = [];
  for (const bloco of input.blocks) {
    if (bloco.minutes > localMinutes) continue;
    const pendentes = input.supplements.filter(
      (s) => s.block === bloco.key && !tomados.has(`${s.id}|${bloco.key}`),
    );
    const atrasos = [...new Set(pendentes.map((s) => s.reminder_delay_min))].sort((a, b) => a - b);
    const dividir = source === "auto" && atrasos.length > 1;
    for (const atraso of dividir ? atrasos : [null]) {
      const doGrupo = pendentes
        .filter((s) => atraso === null || s.reminder_delay_min === atraso)
        .filter(elegivel);
      if (doGrupo.length === 0) continue;
      grupos.push({
        prompt_id:
          `${localDate}.${bloco.key}.${prefixo}${dois(hora)}` + (dividir ? `.r${atraso}` : ""),
        block: bloco.key,
        message: `${bloco.label}: ${doGrupo.map((s) => s.name).join(", ")}`,
        items: doGrupo.map((s) => ({ supplement_id: s.id, name: s.name, dose: s.dose })),
        reminder_delay_min: Math.min(...doGrupo.map((s) => s.reminder_delay_min)),
      });
    }
  }
  return grupos;
}
