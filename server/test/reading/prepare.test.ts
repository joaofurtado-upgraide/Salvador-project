import sharp from "sharp";
import { describe, expect, it, vi } from "vitest";
import { MAX_IMAGE_SIDE, prepareParts, PrepareError } from "../../src/domain/reading/prepare.js";

async function jpeg(w: number, h: number, orientation?: number): Promise<Uint8Array> {
  const img = sharp({ create: { width: w, height: h, channels: 3, background: "#808080" } }).jpeg();
  const buf = await (orientation ? img.withMetadata({ orientation }) : img).toBuffer();
  return new Uint8Array(buf);
}

async function dims(base64: string): Promise<[number, number]> {
  const m = await sharp(Buffer.from(base64, "base64")).metadata();
  return [m.width ?? 0, m.height ?? 0];
}

describe("prepareParts", () => {
  it("PDF vai como está, em base64", async () => {
    const bytes = new TextEncoder().encode("%PDF-1.7 x");
    const p = await prepareParts([{ bytes, mime: "application/pdf" }]);
    expect(p).toEqual([{ type: "pdf", base64: Buffer.from(bytes).toString("base64") }]);
  });

  it("imagem grande: lado maior até 2576 px, JPEG", async () => {
    const p = await prepareParts([{ bytes: await jpeg(4000, 3000), mime: "image/jpeg" }]);
    expect(p[0]).toMatchObject({ type: "image", mediaType: "image/jpeg" });
    const [w, h] = await dims((p[0] as { base64: string }).base64);
    expect(Math.max(w, h)).toBe(MAX_IMAGE_SIDE);
    expect(w).toBe(2576);
    expect(h).toBe(1932);
  });

  it("imagem pequena não é ampliada", async () => {
    const p = await prepareParts([{ bytes: await jpeg(800, 600), mime: "image/jpeg" }]);
    expect(await dims((p[0] as { base64: string }).base64)).toEqual([800, 600]);
  });

  it("corrige a rotação pelo EXIF (orientação 6 = rodar 90 graus)", async () => {
    const p = await prepareParts([{ bytes: await jpeg(800, 600, 6), mime: "image/jpeg" }]);
    expect(await dims((p[0] as { base64: string }).base64)).toEqual([600, 800]);
  });

  it("PNG e WebP passam a JPEG", async () => {
    const png = new Uint8Array(
      await sharp({ create: { width: 10, height: 10, channels: 3, background: "#fff" } })
        .png()
        .toBuffer(),
    );
    const webp = new Uint8Array(
      await sharp({ create: { width: 10, height: 10, channels: 3, background: "#fff" } })
        .webp()
        .toBuffer(),
    );
    const p = await prepareParts([
      { bytes: png, mime: "image/png" },
      { bytes: webp, mime: "image/webp" },
    ]);
    for (const x of p) {
      expect(x).toMatchObject({ type: "image", mediaType: "image/jpeg" });
      const m = await sharp(Buffer.from((x as { base64: string }).base64, "base64")).metadata();
      expect(m.format).toBe("jpeg");
    }
  });

  it("HEIC/HEIF passam pelo conversor; JPEG não", async () => {
    const convertHeic = vi.fn(async () => jpeg(100, 50));
    const heic = new Uint8Array([1, 2, 3]);
    const p = await prepareParts(
      [
        { bytes: heic, mime: "image/heic" },
        { bytes: heic, mime: "image/heif" },
        { bytes: await jpeg(10, 10), mime: "image/jpeg" },
      ],
      { convertHeic },
    );
    expect(convertHeic).toHaveBeenCalledTimes(2);
    expect(await dims((p[0] as { base64: string }).base64)).toEqual([100, 50]);
    expect(p).toHaveLength(3);
  });

  it("lote: uma parte por página, pela ordem recebida", async () => {
    const a = await jpeg(100, 100);
    const b = await jpeg(200, 100);
    const p = await prepareParts([
      { bytes: a, mime: "image/jpeg" },
      { bytes: b, mime: "image/jpeg" },
    ]);
    expect(await dims((p[0] as { base64: string }).base64)).toEqual([100, 100]);
    expect(await dims((p[1] as { base64: string }).base64)).toEqual([200, 100]);
  });

  it("tipo desconhecido e imagem corrompida são erros com código estável", async () => {
    await expect(
      prepareParts([{ bytes: new Uint8Array([1]), mime: "text/plain" }]),
    ).rejects.toMatchObject({
      code: "unsupported_media",
    });
    const e = await prepareParts([{ bytes: new Uint8Array([1, 2, 3]), mime: "image/jpeg" }]).catch(
      (x) => x,
    );
    expect(e).toBeInstanceOf(PrepareError);
    expect(e.code).toBe("image_conversion_failed");
  });
});
