// Preparação do que vai para o LLM: PDF como está; fotografias em JPEG (HEIC convertido), com a
// rotação corrigida e o lado maior até 2576 px. O original nunca muda: isto são derivados em memória.
import convertHeicDefault from "heic-convert";
import sharp from "sharp";
import type { LlmPart } from "../../llm/client.js";

export const MAX_IMAGE_SIDE = 2576;

export type PrepareErrorCode = "unsupported_media" | "image_conversion_failed";

export class PrepareError extends Error {
  readonly code: PrepareErrorCode;
  constructor(code: PrepareErrorCode, options?: ErrorOptions) {
    super(code, options);
    this.name = "PrepareError";
    this.code = code;
  }
}

export interface PageInput {
  bytes: Uint8Array;
  mime: string;
}

export type HeicConverter = (bytes: Uint8Array) => Promise<Uint8Array>;

const heicPadrao: HeicConverter = async (bytes) => {
  const out = await convertHeicDefault({ buffer: bytes, format: "JPEG", quality: 0.92 });
  return new Uint8Array(out);
};

export interface PrepareOptions {
  convertHeic?: HeicConverter;
}

/** Uma parte por página, pela ordem recebida (um lote vai todo numa só chamada). */
export async function prepareParts(
  pages: PageInput[],
  opts: PrepareOptions = {},
): Promise<LlmPart[]> {
  const convertHeic = opts.convertHeic ?? heicPadrao;
  const partes: LlmPart[] = [];
  for (const p of pages) {
    if (p.mime === "application/pdf") {
      partes.push({ type: "pdf", base64: Buffer.from(p.bytes).toString("base64") });
      continue;
    }
    if (!/^image\/(jpeg|png|webp|heic|heif)$/.test(p.mime)) {
      throw new PrepareError("unsupported_media");
    }
    try {
      const origem = /^image\/(heic|heif)$/.test(p.mime) ? await convertHeic(p.bytes) : p.bytes;
      const jpeg = await sharp(origem)
        .rotate()
        .resize({
          width: MAX_IMAGE_SIDE,
          height: MAX_IMAGE_SIDE,
          fit: "inside",
          withoutEnlargement: true,
        })
        .jpeg({ quality: 90 })
        .toBuffer();
      partes.push({ type: "image", mediaType: "image/jpeg", base64: jpeg.toString("base64") });
    } catch (e) {
      throw new PrepareError("image_conversion_failed", { cause: e });
    }
  }
  return partes;
}
