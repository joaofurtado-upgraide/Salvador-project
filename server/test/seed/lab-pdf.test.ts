import { describe, expect, it } from "vitest";
import { isPasswordProtectedPdf } from "../../src/domain/pdf.js";
import { sniffMime } from "../../src/domain/mime.js";
import { labDocuments, renderLabPdf } from "../../src/seed/lab-pdf.js";

describe("seed:lab-pdf", () => {
  it("gera um PDF válido por cada análise do gerador (sem escrever em disco)", async () => {
    const docs = labDocuments("teste-pdf", "2026-12-14");
    expect(docs).toHaveLength(2);
    for (const d of docs) {
      const pdf = await renderLabPdf(d);
      expect(sniffMime(new Uint8Array(pdf))).toBe("application/pdf");
      expect(isPasswordProtectedPdf(new Uint8Array(pdf))).toBe(false);
      expect(pdf.byteLength).toBeGreaterThan(1000);
    }
  });
});
