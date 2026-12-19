import { randomBytes } from "node:crypto";
import { Readable, Writable, type Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { describe, expect, it } from "vitest";
import {
  BLOCO,
  BackupCryptoError,
  decryptStream,
  encryptStream,
  parseBackupKey,
} from "../../src/ops/backup-crypto.js";

const chave = randomBytes(32);

async function recolher(origem: Readable, passo: Transform): Promise<Buffer> {
  const partes: Buffer[] = [];
  const fim = new Writable({
    write(chunk: Buffer, _enc, cb) {
      partes.push(chunk);
      cb();
    },
  });
  await pipeline(origem, passo, fim);
  return Buffer.concat(partes);
}

const cifrar = (dados: Buffer, pedaco = 64 * 1024) =>
  recolher(
    Readable.from(
      Array.from({ length: Math.ceil(dados.length / pedaco) }, (_, i) =>
        dados.subarray(i * pedaco, (i + 1) * pedaco),
      ),
    ),
    encryptStream(chave),
  );
const decifrar = (cifrado: Buffer, pedaco = 10_000, k = chave) =>
  recolher(
    Readable.from(
      Array.from({ length: Math.ceil(cifrado.length / pedaco) }, (_, i) =>
        cifrado.subarray(i * pedaco, (i + 1) * pedaco),
      ),
    ),
    decryptStream(k),
  );

describe("encriptação dos backups", () => {
  it.each([0, 1, 1000, BLOCO, BLOCO + 1, 3 * BLOCO + 123])(
    "ida e volta com %i bytes (vários blocos, pedaços desalinhados)",
    async (n) => {
      const dados = randomBytes(n);
      const cifrado = await cifrar(dados);
      expect(cifrado.subarray(0, 4).toString()).toBe("HHBK");
      if (n >= 1000) expect(cifrado.includes(dados.subarray(0, 64))).toBe(false);
      expect((await decifrar(cifrado)).equals(dados)).toBe(true);
    },
  );

  it("pedaços muito pequenos (256 bytes) dão o mesmo resultado, sem copiar tudo a cada pedaço", async () => {
    const dados = randomBytes(2 * BLOCO + 77);
    const cifrado = await cifrar(dados);
    const inicio = Date.now();
    expect((await decifrar(cifrado, 256)).equals(dados)).toBe(true);
    // Com o Buffer.concat quadrático isto demorava dezenas de segundos; agora é imediato.
    expect(Date.now() - inicio).toBeLessThan(10_000);
  });

  it("um comprimento de bloco impossível falha logo, sem esperar pelo resto do fluxo", async () => {
    const cifrado = await cifrar(randomBytes(500));
    cifrado.writeUInt32BE(BLOCO + 1, 13);
    await expect(decifrar(cifrado, 100)).rejects.toBeInstanceOf(BackupCryptoError);
  });

  it("duas encriptações do mesmo texto dão resultados diferentes", async () => {
    const dados = randomBytes(500);
    expect((await cifrar(dados)).equals(await cifrar(dados))).toBe(false);
  });

  it("chave errada falha com backup_decrypt_failed", async () => {
    const cifrado = await cifrar(randomBytes(5000));
    await expect(decifrar(cifrado, 10_000, randomBytes(32))).rejects.toMatchObject({
      code: "backup_decrypt_failed",
    });
  });

  it("um byte alterado falha", async () => {
    const cifrado = await cifrar(randomBytes(5000));
    cifrado[cifrado.length - 30] = cifrado[cifrado.length - 30]! ^ 1;
    await expect(decifrar(cifrado)).rejects.toBeInstanceOf(BackupCryptoError);
  });

  it("ficheiro cortado (no fim de um bloco ou a meio) falha", async () => {
    const cifrado = await cifrar(randomBytes(3 * BLOCO + 10));
    await expect(decifrar(cifrado.subarray(0, cifrado.length - 5))).rejects.toBeInstanceOf(
      BackupCryptoError,
    );
    const umBloco = 13 + 4 + BLOCO + 16;
    await expect(decifrar(cifrado.subarray(0, umBloco))).rejects.toBeInstanceOf(BackupCryptoError);
    await expect(decifrar(cifrado.subarray(0, 5))).rejects.toBeInstanceOf(BackupCryptoError);
  });

  it("blocos trocados ou lixo no fim falham", async () => {
    const cifrado = await cifrar(randomBytes(3 * BLOCO));
    const b = 4 + BLOCO + 16;
    const trocado = Buffer.concat([
      cifrado.subarray(0, 13),
      cifrado.subarray(13 + b, 13 + 2 * b),
      cifrado.subarray(13, 13 + b),
      cifrado.subarray(13 + 2 * b),
    ]);
    await expect(decifrar(trocado)).rejects.toBeInstanceOf(BackupCryptoError);
    await expect(decifrar(Buffer.concat([cifrado, Buffer.from([1, 2, 3])]))).rejects.toBeInstanceOf(
      BackupCryptoError,
    );
  });

  it("parseBackupKey exige 32 bytes em base64", () => {
    expect(parseBackupKey(randomBytes(32).toString("base64")).length).toBe(32);
    expect(() => parseBackupKey(undefined)).toThrow(/BACKUP_ENCRYPTION_KEY/);
    expect(() => parseBackupKey("curta")).toThrow(/BACKUP_ENCRYPTION_KEY/);
  });
});
