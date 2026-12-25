import { z } from "zod";
import type { Db } from "../db/db.js";
import { runWrite } from "./audit.js";
import { agora, type Ctx } from "./types.js";

export const saveNoteInput = z.strictObject({
  text: z
    .string()
    .trim()
    .min(1, "o texto da nota não pode estar vazio")
    .max(5000)
    .describe("Texto da nota, tal como o utilizador a quer guardar (1 a 5000 caracteres)."),
  topic: z.string().trim().min(1).max(200).optional().describe("Tema da nota, em poucas palavras."),
  doctor_id: z.uuid().optional().describe("Id do médico a quem a nota diz respeito (opcional)."),
  sources: z
    .array(
      z.strictObject({
        title: z.string().trim().min(1).max(300).describe("Título da fonte."),
        url: z
          .url()
          .max(2000)
          .refine((u) => u.startsWith("https://"), "o endereço da fonte tem de ser https")
          .describe("Endereço https da fonte."),
      }),
    )
    .max(10)
    .optional()
    .describe("Fontes consultadas (até 10), cada uma com título e endereço https."),
});

export type NoteSource = { title: string; url: string };

export interface SavedNote {
  id: string;
  created_at: Date;
  topic: string | null;
  sources: NoteSource[];
}

/** Grava no arquivo (note + archive_text). Nunca escreve em factos. */
export function saveNote(db: Db, ctx: Ctx, input: unknown): Promise<SavedNote> {
  return runWrite(
    db,
    ctx,
    {
      action: "save_note",
      entity: "note",
      schema: saveNoteInput,
      async run(tx, i) {
        const n = await tx.query<SavedNote>(
          `insert into arquivo.note (text, topic, doctor_id, sources, created_at)
           values ($1, $2, $3, $4::jsonb, $5)
           returning id, created_at, topic, sources`,
          [
            i.text,
            i.topic ?? null,
            i.doctor_id ?? null,
            JSON.stringify(i.sources ?? []),
            agora(ctx),
          ],
        );
        const nota = n.rows[0] as SavedNote;
        await tx.query(
          `insert into arquivo.archive_text (note_id, language, title, body, created_at)
           values ($1, 'pt', $2, $3, $4)`,
          [nota.id, i.topic ?? i.text.slice(0, 60), i.text, agora(ctx)],
        );
        return {
          result: nota,
          entityId: nota.id,
          fields: [
            "text",
            ...(i.topic ? ["topic"] : []),
            ...(i.doctor_id ? ["doctor_id"] : []),
            ...(i.sources && i.sources.length > 0 ? ["sources"] : []),
          ],
        };
      },
    },
    input,
  );
}
