// PDF fictício de análises a partir do gerador (seed:lab-pdf). Serve para ensaiar a leitura com o
// LLM a sério (teste ao vivo). Os PDFs vão para uma pasta ignorada pelo git, nunca são commitados.
import { mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { errorCode, log } from "../log.js";
import PDFDocument from "pdfkit";
import { getMarker } from "../domain/markers/dictionary.js";
import { generate } from "./generate.js";
import type { SeedDocument } from "./labs.js";

export const DEFAULT_LAB_PDF_DIR = ".tmp/lab-pdfs";

export function isLabDocument(d: SeedDocument): boolean {
  return d.kind === "lab";
}

/** Renderiza uma análise do gerador num PDF simples (cabeçalho e tabela com o texto como impresso). */
export function renderLabPdf(d: SeedDocument): Promise<Buffer> {
  return new Promise((resolver, rejeitar) => {
    const pdf = new PDFDocument({ size: "A4", margin: 40 });
    const partes: Buffer[] = [];
    pdf.on("data", (c: Buffer) => partes.push(c));
    pdf.on("end", () => resolver(Buffer.concat(partes)));
    pdf.on("error", rejeitar);

    pdf.fontSize(16).text(`${d.extraction.lab ?? "Laboratório"} (documento fictício)`);
    pdf.fontSize(10).text("Boletim de análises clínicas. Dados gerados, sem valor clínico.");
    pdf.moveDown(0.5);
    pdf.text(`Data da colheita: ${d.doc_date}`);
    pdf.moveDown();
    const colunas = [40, 230, 320, 400];
    const linha = (a: string, b: string, c: string, e: string): void => {
      const y = pdf.y;
      pdf.text(a, colunas[0], y, { width: 185 });
      pdf.text(b, colunas[1], y, { width: 85 });
      pdf.text(c, colunas[2], y, { width: 75 });
      pdf.text(e, colunas[3], y, { width: 150 });
      pdf.moveDown(0.3);
    };
    pdf.font("Helvetica-Bold");
    linha("Análise", "Resultado", "Unidade", "Valores de referência");
    pdf.font("Helvetica");
    for (const m of d.extraction.markers) {
      if (pdf.y > 760) pdf.addPage();
      const nome = getMarker(m.marker)?.name_pt ?? m.marker;
      linha(nome, String(m.value).replace(".", ","), m.unit, m.ref_text.replaceAll(".", ","));
    }
    pdf.end();
  });
}

/** Análises do gerador para uma semente e âncora (as que têm marcadores de laboratório). */
export function labDocuments(seed: string, anchor: string): SeedDocument[] {
  return generate({ seed, anchorDate: anchor }).documents.filter(isLabDocument);
}

export async function writeLabPdfs(dir: string, seed: string, anchor: string): Promise<string[]> {
  await mkdir(dir, { recursive: true });
  const escritos: string[] = [];
  for (const d of labDocuments(seed, anchor)) {
    const ficheiro = join(dir, d.filename);
    await writeFile(ficheiro, await renderLabPdf(d));
    escritos.push(ficheiro);
  }
  return escritos;
}

async function main(): Promise<void> {
  const [outArg, seedArg, anchorArg] = process.argv.slice(2);
  // Por omissão: server/.tmp/lab-pdfs (ignorada pelo git).
  const dir = resolve(outArg ?? DEFAULT_LAB_PDF_DIR);
  const anchor = anchorArg ?? new Date().toISOString().slice(0, 10);
  const ficheiros = await writeLabPdfs(dir, seedArg ?? "health-hub-staging", anchor);
  log.info("seed.lab_pdf", { count: ficheiros.length });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((e: unknown) => {
    log.error("seed.lab_pdf_failed", { error_code: errorCode(e) });
    process.exit(1);
  });
}
