// PRNG com semente (mulberry32 a partir de um hash da string). Nunca Math.random.

export interface Rng {
  /** Uniforme em [0, 1). */
  next(): number;
  /** Uniforme em [min, max). */
  range(min: number, max: number): number;
  /** Inteiro uniforme em [min, max] (inclusivo). */
  int(min: number, max: number): number;
  /** Normal(0, 1) por Box-Muller. */
  normal(): number;
  chance(p: number): boolean;
  /** Sub-gerador independente: mexer num não altera os outros. */
  fork(label: string): Rng;
  /** UUID v4 determinístico. */
  uuid(): string;
}

/** Hash de 32 bits (xmur3) de uma string. */
function hash(texto: string): number {
  let h = 1779033703 ^ texto.length;
  for (let i = 0; i < texto.length; i++) {
    h = Math.imul(h ^ texto.charCodeAt(i), 3432918353);
    h = (h << 13) | (h >>> 19);
  }
  h = Math.imul(h ^ (h >>> 16), 2246822507);
  h = Math.imul(h ^ (h >>> 13), 3266489909);
  return (h ^ (h >>> 16)) >>> 0;
}

export function createRng(seed: string): Rng {
  let estado = hash(seed);
  const next = (): number => {
    estado = (estado + 0x6d2b79f5) >>> 0;
    let t = estado;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const rng: Rng = {
    next,
    range: (min, max) => min + (max - min) * next(),
    int: (min, max) => min + Math.floor(next() * (max - min + 1)),
    normal() {
      const u = 1 - next();
      const v = next();
      return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
    },
    chance: (p) => next() < p,
    fork: (label) => createRng(`${seed}/${label}`),
    uuid() {
      const hex = Array.from({ length: 32 }, () => Math.floor(next() * 16).toString(16));
      hex[12] = "4";
      hex[16] = "89ab"[Math.floor(next() * 4)] as string;
      const s = hex.join("");
      return `${s.slice(0, 8)}-${s.slice(8, 12)}-${s.slice(12, 16)}-${s.slice(16, 20)}-${s.slice(20)}`;
    },
  };
  return rng;
}
