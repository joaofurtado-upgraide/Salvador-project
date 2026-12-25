import { describe, expect, it } from "vitest";
import { isPasswordProtectedPdf } from "../../src/domain/pdf.js";
import { gerarPdf as gerar } from "../helpers/pdf-files.js";

const enc = (s: string) => new TextEncoder().encode(s);
const corpo = "%PDF-1.7\n1 0 obj\n<< /Type /Catalog >>\nendobj\n";

describe("isPasswordProtectedPdf", () => {
  it("PDF normal: não", () => {
    expect(isPasswordProtectedPdf(enc(`${corpo}trailer\n<< /Size 2 /Root 1 0 R >>\n%%EOF\n`))).toBe(
      false,
    );
  });
  it("/Encrypt que não se consegue verificar (sem objeto, revisão desconhecida): incerto, não marca", () => {
    expect(
      isPasswordProtectedPdf(
        enc(`${corpo}trailer\n<< /Size 9 /Root 1 0 R /Encrypt 8 0 R >>\n%%EOF`),
      ),
    ).toBe(false);
    expect(
      isPasswordProtectedPdf(enc(`${corpo}trailer\n<< /Encrypt <</Filter /Standard /R 9>> >>`)),
    ).toBe(false);
    expect(
      isPasswordProtectedPdf(
        enc(`${corpo}8 0 obj\n<< /Filter /Other /R 3 >>\nendobj\ntrailer\n<< /Encrypt 8 0 R >>`),
      ),
    ).toBe(false);
  });
  it("a palavra Encrypt no meio de um ficheiro grande (conteúdo) não conta", () => {
    const meio = `/Encrypt 8 0 R${"x".repeat(200_000)}`;
    expect(
      isPasswordProtectedPdf(enc(`${corpo}${"y".repeat(20_000)}${meio}trailer\n<< /Size 2 >>`)),
    ).toBe(false);
  });
  it("não-PDF: não", () => {
    expect(isPasswordProtectedPdf(enc("/Encrypt 1 0 R"))).toBe(false);
  });
});

// pdfkit: 1.3 = RC4 40 bits (R2), 1.4 = RC4 128 (R3), 1.5 = AES-128 (R4), 1.7ext3 = AES-256 (R5),
// 1.7ext8 = AES-256 (R6).
describe.each(["1.3", "1.4", "1.5", "1.7ext3", "1.7ext8"])("PDF gerado (pdfVersion %s)", (v) => {
  it("só owner password (palavra-passe de utilizador vazia): abre, não marca", async () => {
    const pdf = await gerar({
      pdfVersion: v,
      ownerPassword: "dono-segredo",
      permissions: { printing: "lowResolution" },
    });
    expect(Buffer.from(pdf).toString("latin1")).toContain("/Encrypt");
    expect(isPasswordProtectedPdf(pdf)).toBe(false);
  });
  it("com palavra-passe de utilizador: marca", async () => {
    const pdf = await gerar({
      pdfVersion: v,
      userPassword: "abre-me",
      ownerPassword: "dono-segredo",
    });
    expect(isPasswordProtectedPdf(pdf)).toBe(true);
  });
  it("sem cifra: não marca", async () => {
    expect(isPasswordProtectedPdf(await gerar({ pdfVersion: v }))).toBe(false);
  });
});
