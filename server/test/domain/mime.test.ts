import { describe, expect, it } from "vitest";
import { sniffMime } from "../../src/domain/mime.js";

const b = (...xs: number[]) => Uint8Array.from(xs);
const asc = (s: string) => [...s].map((c) => c.charCodeAt(0));
const ftyp = (brand: string, ...compat: string[]) =>
  Uint8Array.from([0, 0, 0, 24, ...asc("ftyp"), ...asc(brand), 0, 0, 0, 0, ...compat.flatMap(asc)]);

describe("sniffMime", () => {
  const casos: Array<[string, Uint8Array, string | null]> = [
    ["PDF", Uint8Array.from(asc("%PDF-1.7\n...")), "application/pdf"],
    ["JPEG", b(0xff, 0xd8, 0xff, 0xe0, 0, 0x10), "image/jpeg"],
    ["PNG", b(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0), "image/png"],
    [
      "WebP",
      Uint8Array.from([...asc("RIFF"), 1, 2, 3, 4, ...asc("WEBP"), ...asc("VP8 ")]),
      "image/webp",
    ],
    [
      "RIFF que não é WebP (WAVE)",
      Uint8Array.from([...asc("RIFF"), 1, 2, 3, 4, ...asc("WAVE")]),
      null,
    ],
    ["HEIC (brand heic)", ftyp("heic"), "image/heic"],
    ["HEIC (brand heix)", ftyp("heix"), "image/heic"],
    ["HEIC (brand hevc)", ftyp("hevc"), "image/heic"],
    ["HEIF (brand mif1)", ftyp("mif1"), "image/heif"],
    ["HEIF (brand msf1)", ftyp("msf1"), "image/heif"],
    ["HEIC com brand maior isom e heic compatível", ftyp("isom", "heic"), "image/heic"],
    ["MP4 (ftyp isom)", ftyp("isom", "mp42"), null],
    ["texto", Uint8Array.from(asc("olá mundo")), null],
    ["vazio", new Uint8Array(0), null],
    ["curto demais", b(0xff, 0xd8), null],
    ["ZIP", b(0x50, 0x4b, 3, 4, 0, 0), null],
  ];
  it.each(casos)("%s", (_nome, bytes, esperado) => {
    expect(sniffMime(bytes)).toBe(esperado);
  });
});
