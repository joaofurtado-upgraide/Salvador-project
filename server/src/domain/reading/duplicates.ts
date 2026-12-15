// Provável duplicado: mesmo laboratório, mesma data de colheita e a maioria dos pares
// marcador/valor iguais a um documento já confirmado (apanha o PDF e a foto da mesma análise).
import type { Queryable } from "../../db/db.js";
import type { VerifiedMarker } from "./verify.js";

const par = (marker: string, dia: string | null, valor: number | null): string =>
  `${marker}|${dia ?? ""}|${valor ?? ""}`;

export async function findProbableDuplicate(
  db: Queryable,
  documentId: string,
  lab: string | null,
  markers: VerifiedMarker[],
): Promise<string | null> {
  const conhecidos = markers.filter((m) => !m.flags.includes("unknown_marker") && m.collected_on);
  if (!lab || lab.trim() === "" || conhecidos.length === 0) return null;
  const datas = [...new Set(conhecidos.map((m) => m.collected_on as string))];
  const r = await db.query<{
    document_id: string;
    marker: string;
    day: string;
    value: number | null;
  }>(
    `select m.document_id, m.marker, to_char(m.collected_on, 'YYYY-MM-DD') as day,
            m.value::float8 as value
       from factos.lab_marker m
       join factos.document_status s on s.document_id = m.document_id and s.status = 'confirmed'
      where m.superseded_by is null
        and m.document_id <> $1
        and lower(btrim(s.lab)) = lower(btrim($2))
        and m.collected_on = any ($3::date[])`,
    [documentId, lab, datas],
  );
  const porDoc = new Map<string, Set<string>>();
  for (const x of r.rows) {
    const s = porDoc.get(x.document_id) ?? new Set<string>();
    s.add(par(x.marker, x.day, x.value));
    porDoc.set(x.document_id, s);
  }
  let melhor: { id: string; iguais: number } | null = null;
  for (const [id, pares] of porDoc) {
    const iguais = conhecidos.filter((m) =>
      pares.has(par(m.marker, m.collected_on, m.value)),
    ).length;
    if (iguais * 2 > conhecidos.length && (!melhor || iguais > melhor.iguais)) {
      melhor = { id, iguais };
    }
  }
  return melhor?.id ?? null;
}
