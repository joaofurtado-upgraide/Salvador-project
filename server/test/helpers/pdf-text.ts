import { extractText, getDocumentProxy } from "unpdf";

/** Texto de um PDF (sem rede), para os testes verificarem o que o documento diz. */
export async function pdfText(bytes: Uint8Array): Promise<string> {
  const doc = await getDocumentProxy(new Uint8Array(bytes));
  const { text } = await extractText(doc, { mergePages: true });
  return text;
}
