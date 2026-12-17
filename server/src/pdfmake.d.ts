// Tipos mínimos do pdfmake 0.3 (só o que o dossiê usa). Não se usa o @types/pdfmake porque traz
// `/// <reference lib="dom" />`, que mistura os tipos DOM com os do Node (fetch e Buffer deixam de bater certo).
declare module "pdfmake" {
  export type Content = string | { [propriedade: string]: unknown } | Content[];
  export type TableCell = Content;

  export interface TDocumentDefinitions {
    pageSize?: string;
    pageMargins?: [number, number, number, number];
    defaultStyle?: Record<string, unknown>;
    info?: { title?: string; author?: string; creationDate?: Date };
    styles?: Record<string, Record<string, unknown>>;
    content: Content;
    footer?: (currentPage: number, pageCount: number) => Content;
  }

  export interface TFontFiles {
    normal: string;
    bold: string;
    italics: string;
    bolditalics: string;
  }

  export function createPdf(definition: TDocumentDefinitions): { getBuffer(): Promise<Buffer> };
  export function setFonts(fonts: Record<string, TFontFiles>): void;
  export function setUrlAccessPolicy(callback: ((url: string) => boolean) | undefined): void;
  export function setLocalAccessPolicy(callback: ((path: string) => boolean) | undefined): void;
}
