// Driver `memory`: só para testes e desenvolvimento.
import {
  assertPutInput,
  assertSha256,
  sha256Hex,
  StoreError,
  type OriginalStore,
  type PutInput,
  type PutResult,
  type StatResult,
  type StoreLink,
} from "./original-store.js";

export class MemoryOriginalStore implements OriginalStore {
  readonly driver = "memory" as const;
  private readonly objects = new Map<string, Uint8Array>();

  async put(input: PutInput): Promise<PutResult> {
    assertPutInput(input);
    const existing = this.keyOf(input.sha256);
    if (existing) return { key: existing };
    const key = `originais/${input.year}/${input.sha256}`;
    this.objects.set(key, new Uint8Array(input.bytes));
    return { key };
  }

  async get(key: string): Promise<Uint8Array> {
    const bytes = this.objects.get(key);
    if (!bytes) throw new StoreError("store_not_found", "Original não encontrado.");
    return new Uint8Array(bytes);
  }

  async stat(key: string): Promise<StatResult | null> {
    const bytes = this.objects.get(key);
    return bytes ? { sizeBytes: bytes.byteLength, sha256: sha256Hex(bytes) } : null;
  }

  async link(key: string): Promise<StoreLink> {
    return { url: `memory://${key}` };
  }

  async findBySha256(sha256: string): Promise<string | null> {
    assertSha256(sha256);
    return this.keyOf(sha256);
  }

  private keyOf(sha256: string): string | null {
    for (const key of this.objects.keys()) if (key.endsWith(`/${sha256}`)) return key;
    return null;
  }
}
