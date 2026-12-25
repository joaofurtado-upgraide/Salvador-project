// Tipo de ficheiro pelos primeiros bytes (o cabeçalho Content-Type do cliente não é de confiança).
// Só os tipos que o Health Hub aceita como originais.

export const ACCEPTED_MIME_TYPES = [
  "application/pdf",
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/heic",
  "image/heif",
] as const;
export type AcceptedMime = (typeof ACCEPTED_MIME_TYPES)[number];

const ascii = (b: Uint8Array, from: number, to: number): string =>
  String.fromCharCode(...b.subarray(from, to));

const HEIC_BRANDS = new Set(["heic", "heix", "hevc", "hevx"]);
const HEIF_BRANDS = new Set(["mif1", "msf1"]);
const MAX_FTYP_BYTES = 64;

function sniffIsoBox(b: Uint8Array): AcceptedMime | null {
  if (b.length < 16 || ascii(b, 4, 8) !== "ftyp") return null;
  const view = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const size = Math.min(view.getUint32(0), MAX_FTYP_BYTES, b.length);
  const brands = [ascii(b, 8, 12)];
  for (let i = 16; i + 4 <= size; i += 4) brands.push(ascii(b, i, i + 4));
  if (brands.some((x) => HEIC_BRANDS.has(x))) return "image/heic";
  if (brands.some((x) => HEIF_BRANDS.has(x))) return "image/heif";
  return null;
}

/** Devolve o tipo aceite que os bytes indicam, ou null se não for nenhum deles. */
export function sniffMime(bytes: Uint8Array): AcceptedMime | null {
  const b = bytes;
  if (b.length >= 5 && ascii(b, 0, 5) === "%PDF-") return "application/pdf";
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if (
    b.length >= 8 &&
    [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every((v, i) => b[i] === v)
  ) {
    return "image/png";
  }
  if (b.length >= 12 && ascii(b, 0, 4) === "RIFF" && ascii(b, 8, 12) === "WEBP") {
    return "image/webp";
  }
  return sniffIsoBox(b);
}
