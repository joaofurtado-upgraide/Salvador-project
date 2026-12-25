import PDFDocument from "pdfkit";

/** PDF fictício gerado pelo pdfkit (com ou sem cifra), para testes. */
export function gerarPdf(opts: Record<string, unknown> = {}): Promise<Uint8Array<ArrayBuffer>> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument(opts);
    const partes: Buffer[] = [];
    doc.on("data", (c: Buffer) => partes.push(c));
    doc.on("end", () => resolve(Uint8Array.from(Buffer.concat(partes))));
    doc.on("error", reject);
    doc.text("Documento fictício de teste");
    doc.end();
  });
}

/** PDF que exige palavra-passe para abrir (palavra-passe de utilizador definida). */
export const pdfComPalavraPasse = (): Promise<Uint8Array<ArrayBuffer>> =>
  gerarPdf({ userPassword: "abre-me", ownerPassword: "dono-segredo" });
