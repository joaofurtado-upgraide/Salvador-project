import { describe, expect, it } from "vitest";
import {
  computeDue,
  type DueBlock,
  type DueGroup,
  type DuePrompt,
  type DueSupplement,
} from "../../src/domain/due.js";

const DIA = "2026-12-14";
const BLOCOS: DueBlock[] = [
  { key: "manha", label: "Manhã", minutes: 9 * 60 },
  { key: "almoco", label: "Almoço", minutes: 13 * 60 },
  { key: "jantar", label: "Jantar", minutes: 20 * 60 },
  { key: "noite", label: "Noite", minutes: 22 * 60 + 30 },
];

const sup = (id: string, name: string, block: string, delay = 60): DueSupplement => ({
  id,
  name,
  dose: "1 cápsula",
  block,
  reminder_delay_min: delay,
});

const hora = (h: number, m = 0): { now: Date; localMinutes: number } => ({
  now: new Date(Date.UTC(2026, 11, 14, h, m, 7)),
  localMinutes: h * 60 + m,
});

function pedir(
  h: number,
  o: {
    m?: number;
    supplements: DueSupplement[];
    intakes?: Array<{ supplement_id: string; block: string; status: string }>;
    prompts?: DuePrompt[];
    source?: "auto" | "manual";
  },
): DueGroup[] {
  const t = hora(h, o.m ?? 0);
  return computeDue({
    now: t.now,
    localDate: DIA,
    localMinutes: t.localMinutes,
    blocks: BLOCOS,
    supplements: o.supplements,
    intakes: o.intakes ?? [],
    prompts: o.prompts ?? [],
    source: o.source ?? "auto",
  });
}

/** Simula o servidor: cada pedido horário regista os avisos emitidos; o utilizador responde (ou não). */
function simular(
  supplements: DueSupplement[],
  horas: number[],
  responder: (h: number, g: DueGroup) => "taken" | "not_taken" | null,
): Map<number, DueGroup[]> {
  const prompts: DuePrompt[] = [];
  const intakes: Array<{ supplement_id: string; block: string; status: string }> = [];
  const saida = new Map<number, DueGroup[]>();
  for (const h of horas) {
    const grupos = pedir(h, { supplements, prompts, intakes });
    saida.set(h, grupos);
    for (const g of grupos) {
      const resposta = responder(h, g);
      const existente = prompts.find((p) => p.prompt_id === g.prompt_id);
      if (!existente) {
        prompts.push({
          prompt_id: g.prompt_id,
          block: g.block,
          source: "auto",
          issued_at: hora(h).now,
          issued_hour: h,
          answer: resposta,
          supplement_ids: g.items.map((i) => i.supplement_id),
        });
      } else if (resposta) existente.answer = resposta;
      if (resposta === "taken") {
        for (const i of g.items) {
          intakes.push({ supplement_id: i.supplement_id, block: g.block, status: "taken" });
        }
      }
    }
  }
  return saida;
}

const A = sup("a", "D3+K2", "manha");
const B = sup("b", "Ómega-3", "manha");

describe("computeDue: o que está pendente", () => {
  it("antes da hora do bloco não há nada", () => {
    expect(pedir(8, { m: 59, supplements: [A, B] })).toEqual([]);
  });

  it("à hora do bloco (inclusive) devolve o bloco com a mensagem e o prompt_id", () => {
    const r = pedir(9, { supplements: [A, B] });
    expect(r).toHaveLength(1);
    expect(r[0]).toMatchObject({
      prompt_id: "2026-12-14.manha.h09",
      block: "manha",
      message: "Manhã: D3+K2, Ómega-3",
      items: [
        { supplement_id: "a", name: "D3+K2", dose: "1 cápsula" },
        { supplement_id: "b", name: "Ómega-3", dose: "1 cápsula" },
      ],
    });
  });

  it("a hora do prompt_id é a hora local do pedido, também a meio da hora", () => {
    expect(pedir(11, { m: 40, supplements: [A] })[0]?.prompt_id).toBe("2026-12-14.manha.h11");
  });

  it("o que já foi tomado sai; o resto fica", () => {
    const r = pedir(9, {
      supplements: [A, B],
      intakes: [{ supplement_id: "a", block: "manha", status: "taken" }],
    });
    expect(r[0]?.items.map((i) => i.supplement_id)).toEqual(["b"]);
    expect(r[0]?.message).toBe("Manhã: Ómega-3");
  });

  it("not_taken e no_answer continuam pendentes; tudo tomado não devolve nada", () => {
    const naoTomado = [{ supplement_id: "a", block: "manha", status: "not_taken" }];
    expect(pedir(9, { supplements: [A], intakes: naoTomado })).toHaveLength(1);
    expect(
      pedir(9, { supplements: [A], intakes: [{ ...naoTomado[0]!, status: "no_answer" }] }),
    ).toHaveLength(1);
    expect(
      pedir(9, { supplements: [A], intakes: [{ ...naoTomado[0]!, status: "taken" }] }),
    ).toEqual([]);
  });

  it("uma toma de outro bloco não conta", () => {
    const r = pedir(9, {
      supplements: [A],
      intakes: [{ supplement_id: "a", block: "noite", status: "taken" }],
    });
    expect(r).toHaveLength(1);
  });

  it("vários blocos passados saem por ordem de bloco", () => {
    const C = sup("c", "Magnésio", "almoco");
    const r = pedir(14, { supplements: [C, A] });
    expect(r.map((g) => g.block)).toEqual(["manha", "almoco"]);
    expect(r[1]?.message).toBe("Almoço: Magnésio");
  });

  it("o bloco da noite só aparece depois das 22:30", () => {
    const N = sup("n", "Melatonina", "noite");
    expect(pedir(22, { m: 29, supplements: [N] })).toEqual([]);
    expect(pedir(22, { m: 30, supplements: [N] })[0]?.prompt_id).toBe("2026-12-14.noite.h22");
  });

  it("suplemento num bloco desconhecido é ignorado", () => {
    expect(pedir(23, { supplements: [sup("x", "X", "tarde")] })).toEqual([]);
  });
});

describe("computeDue: critérios do S4 (atrasos do lembrete)", () => {
  const seis = [sup("a", "D3+K2", "manha", 360)];
  const horas = Array.from({ length: 17 }, (_, i) => 7 + i);

  it('"Não tomei" às 9h com atraso de 6 h: nada das 10h às 14h, volta às 15h', () => {
    const r = simular(seis, horas, (h) => (h === 9 ? "not_taken" : null));
    expect(r.get(9)).toHaveLength(1);
    for (const h of [10, 11, 12, 13, 14]) expect(r.get(h), `às ${h}h`).toEqual([]);
    expect(r.get(15)?.[0]?.prompt_id).toBe("2026-12-14.manha.h15");
    expect(r.get(15)?.[0]?.items).toHaveLength(1);
  });

  it('"Tomei" às 9h: nunca mais nesse dia', () => {
    const r = simular(seis, horas, (h) => (h === 9 ? "taken" : null));
    expect(r.get(9)).toHaveLength(1);
    for (const h of horas.filter((x) => x > 9)) expect(r.get(h), `às ${h}h`).toEqual([]);
  });

  it("um aviso sem resposta comporta-se como não tomei: volta passado o atraso", () => {
    const r = simular(seis, horas, () => null);
    expect(r.get(9)).toHaveLength(1);
    for (const h of [10, 11, 12, 13, 14]) expect(r.get(h)).toEqual([]);
    expect(r.get(15)).toHaveLength(1);
    // e passadas mais 6 h (21h) volta outra vez
    for (const h of [16, 17, 18, 19, 20]) expect(r.get(h)).toEqual([]);
    expect(r.get(21)).toHaveLength(1);
  });

  it("o atraso conta desde a hora do aviso, não desde o minuto exato (90 min: volta às 11h)", () => {
    const r = simular([sup("a", "X", "manha", 90)], horas, () => null);
    expect(r.get(9)).toHaveLength(1);
    expect(r.get(10)).toEqual([]);
    expect(r.get(11)).toHaveLength(1);
  });

  it("antes de qualquer aviso, aparece logo (mesmo com atraso grande)", () => {
    expect(pedir(12, { supplements: seis })).toHaveLength(1);
  });

  it("repetir o pedido na mesma hora devolve o mesmo prompt_id enquanto não houver resposta", () => {
    const primeiro = pedir(9, { supplements: [A] })[0] as DueGroup;
    const prompts: DuePrompt[] = [
      {
        prompt_id: primeiro.prompt_id,
        block: "manha",
        source: "auto",
        issued_at: hora(9).now,
        issued_hour: 9,
        answer: null,
        supplement_ids: ["a"],
      },
    ];
    const segundo = pedir(9, { m: 20, supplements: [A], prompts });
    expect(segundo).toHaveLength(1);
    expect(segundo[0]?.prompt_id).toBe(primeiro.prompt_id);
  });

  it("depois de respondido nessa hora, não volta a ser devolvido (mesmo com atraso de 15 min)", () => {
    const prompts: DuePrompt[] = [
      {
        prompt_id: "2026-12-14.manha.h09",
        block: "manha",
        source: "auto",
        issued_at: hora(9).now,
        issued_hour: 9,
        answer: "not_taken",
        supplement_ids: ["a"],
      },
    ];
    expect(pedir(9, { m: 20, supplements: [sup("a", "X", "manha", 15)], prompts })).toEqual([]);
  });
});

describe("computeDue: atrasos diferentes no mesmo bloco", () => {
  const X = sup("x", "Rápido", "manha", 60);
  const Y = sup("y", "Lento", "manha", 360);

  it("primeiro pedido: dois avisos separados, com sufixo .r<atraso>", () => {
    const r = pedir(9, { supplements: [X, Y] });
    expect(r.map((g) => g.prompt_id)).toEqual([
      "2026-12-14.manha.h09.r60",
      "2026-12-14.manha.h09.r360",
    ]);
    expect(r[0]?.items.map((i) => i.supplement_id)).toEqual(["x"]);
    expect(r[1]?.items.map((i) => i.supplement_id)).toEqual(["y"]);
    expect(r[0]?.message).toBe("Manhã: Rápido");
  });

  it("uma hora depois só volta o de atraso curto, continua separado", () => {
    const r = simular([X, Y], [9, 10], (h) => (h === 9 ? "not_taken" : null));
    expect(r.get(10)).toHaveLength(1);
    expect(r.get(10)?.[0]?.prompt_id).toBe("2026-12-14.manha.h10.r60");
    expect(r.get(10)?.[0]?.items.map((i) => i.supplement_id)).toEqual(["x"]);
  });

  it("às 15h voltam os dois (6 h depois), ainda separados", () => {
    const r = simular([X, Y], [9, 10, 11, 12, 13, 14, 15], () => "not_taken");
    expect(r.get(15)?.map((g) => g.items[0]?.supplement_id)).toEqual(["x", "y"]);
  });

  it("atrasos iguais no mesmo bloco ficam juntos, sem sufixo", () => {
    const r = pedir(9, { supplements: [X, sup("z", "Outro", "manha", 60)] });
    expect(r).toHaveLength(1);
    expect(r[0]?.prompt_id).toBe("2026-12-14.manha.h09");
  });
});

describe("computeDue: source manual", () => {
  const C = sup("c", "Magnésio", "almoco", 720);

  it("devolve todos os pendentes do dia, sem olhar para atrasos, com prefixo .m<hora>", () => {
    const prompts: DuePrompt[] = [
      {
        prompt_id: "2026-12-14.manha.h09",
        block: "manha",
        source: "auto",
        issued_at: hora(9).now,
        issued_hour: 9,
        answer: "not_taken",
        supplement_ids: ["a", "b"],
      },
    ];
    const r = pedir(14, { m: 5, supplements: [A, B, C], prompts, source: "manual" });
    expect(r.map((g) => g.prompt_id)).toEqual(["2026-12-14.manha.m14", "2026-12-14.almoco.m14"]);
    expect(r[0]?.items).toHaveLength(2);
  });

  it("não divide o bloco por atrasos diferentes", () => {
    const r = pedir(9, {
      supplements: [sup("x", "Rápido", "manha", 60), sup("y", "Lento", "manha", 360)],
      source: "manual",
    });
    expect(r).toHaveLength(1);
    expect(r[0]?.items).toHaveLength(2);
  });

  it("continua a excluir o que já foi tomado e o que ainda não é a hora", () => {
    const r = pedir(10, {
      supplements: [A, B, C],
      intakes: [{ supplement_id: "a", block: "manha", status: "taken" }],
      source: "manual",
    });
    expect(r).toHaveLength(1);
    expect(r[0]?.items.map((i) => i.supplement_id)).toEqual(["b"]);
  });

  it("avisos manuais nunca contam para os atrasos do modo auto", () => {
    const prompts: DuePrompt[] = [
      {
        prompt_id: "2026-12-14.manha.m09",
        block: "manha",
        source: "manual",
        issued_at: hora(9).now,
        issued_hour: 9,
        answer: "not_taken",
        supplement_ids: ["a"],
      },
    ];
    const r = pedir(10, { supplements: [sup("a", "X", "manha", 360)], prompts });
    expect(r).toHaveLength(1);
    expect(r[0]?.prompt_id).toBe("2026-12-14.manha.h10");
  });
});
