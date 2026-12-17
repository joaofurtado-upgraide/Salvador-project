import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  decryptSecret,
  encryptSecret,
  isValidEncryptionKey,
  parseEncryptionKey,
} from "../../src/oauth/crypto.js";

const chave = randomBytes(32);

describe("encriptação dos tokens", () => {
  it("faz ida e volta e não deixa o texto em claro", () => {
    const blob = encryptSecret(chave, "token-secreto-123");
    expect(blob.toString("utf8")).not.toContain("token-secreto-123");
    expect(decryptSecret(chave, blob)).toBe("token-secreto-123");
  });

  it("usa um iv novo de cada vez", () => {
    expect(encryptSecret(chave, "x").equals(encryptSecret(chave, "x"))).toBe(false);
  });

  it("falha com outra chave ou com o valor alterado", () => {
    const blob = encryptSecret(chave, "x");
    expect(() => decryptSecret(randomBytes(32), blob)).toThrow();
    const alterado = Buffer.from(blob);
    alterado[alterado.length - 1] = (alterado[alterado.length - 1] ?? 0) ^ 1;
    expect(() => decryptSecret(chave, alterado)).toThrow();
    expect(() => decryptSecret(chave, Buffer.alloc(3))).toThrow();
  });

  it("só aceita chaves de 32 bytes em base64", () => {
    expect(isValidEncryptionKey(chave.toString("base64"))).toBe(true);
    expect(isValidEncryptionKey(randomBytes(16).toString("base64"))).toBe(false);
    expect(isValidEncryptionKey("curta")).toBe(false);
    expect(parseEncryptionKey(chave.toString("base64")).equals(chave)).toBe(true);
    expect(() => parseEncryptionKey(undefined)).toThrow(/TOKEN_ENCRYPTION_KEY/);
  });
});
