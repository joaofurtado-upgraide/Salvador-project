import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createMigratedDatabase, withClient, type TestDatabase } from "../helpers/db.js";

let db: TestDatabase;
beforeAll(async () => {
  db = await createMigratedDatabase();
});
afterAll(async () => {
  await db.drop();
});

describe("factos.supplement_version", () => {
  it("impede duas versões abertas para o mesmo suplemento", async () => {
    await withClient(db.appUrl, async (c) => {
      const s = await c.query<{ id: string }>(
        "insert into factos.supplement (name, started_on, origin) values ('Suplemento fictício', '2026-01-01', 'setup') returning id",
      );
      const id = s.rows[0]?.id;
      const inserir = (de: string, ate: string | null) =>
        c.query(
          "insert into factos.supplement_version (supplement_id, valid_from, valid_to, dose, block) values ($1, $2, $3, '1 cápsula', 'manha')",
          [id, de, ate],
        );
      await inserir("2026-01-01", "2026-02-01");
      await inserir("2026-02-01", null);
      await expect(inserir("2026-03-01", null)).rejects.toMatchObject({ code: "23505" });
    });
  });

  it("não aceita blocos inexistentes", async () => {
    await withClient(db.appUrl, async (c) => {
      const s = await c.query<{ id: string }>(
        "insert into factos.supplement (name, started_on, origin) values ('Outro', '2026-01-01', 'setup') returning id",
      );
      await expect(
        c.query(
          "insert into factos.supplement_version (supplement_id, valid_from, dose, block) values ($1, '2026-01-01', 'x', 'madrugada')",
          [s.rows[0]?.id],
        ),
      ).rejects.toMatchObject({ code: "23503" });
    });
  });
});
