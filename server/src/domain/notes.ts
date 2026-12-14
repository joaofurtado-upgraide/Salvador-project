import { z } from "zod";
import type { Db } from "../db/db.js";
import { runWrite } from "./audit.js";
import type { Ctx } from "./types.js";

export const saveNoteInput = z.strictObject({
  text: z.string().trim().min(1, "o texto da nota não pode estar vazio").max(20000),
  topic: z.string().trim().min(1).max(200).optional(),
  doctor_id: z.uuid().optional(),
});

export interface SavedNote {
  id: string;
  created_at: Date;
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
          `insert into arquivo.note (text, topic, doctor_id) values ($1, $2, $3)
           returning id, created_at`,
          [i.text, i.topic ?? null, i.doctor_id ?? null],
        );
        const nota = n.rows[0] as SavedNote;
        await tx.query(
          `insert into arquivo.archive_text (note_id, language, title, body)
           values ($1, 'pt', $2, $3)`,
          [nota.id, i.topic ?? i.text.slice(0, 60), i.text],
        );
        return {
          result: nota,
          entityId: nota.id,
          fields: ["text", ...(i.topic ? ["topic"] : []), ...(i.doctor_id ? ["doctor_id"] : [])],
        };
      },
    },
    input,
  );
}
