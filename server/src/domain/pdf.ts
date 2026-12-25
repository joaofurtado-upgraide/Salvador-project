// Deteção de PDF que exige palavra-passe para abrir, sem ler o PDF. Um PDF com só "owner password"
// (restrições de cópia ou impressão, comum nos portais dos laboratórios) tem /Encrypt mas abre com
// a palavra-passe de utilizador vazia: esses lêem-se normalmente. Só se marca `pdf_password` quando
// se PROVA que a palavra-passe vazia não abre o ficheiro (algoritmos 6 e 11 da ISO 32000, revisões
// 2 a 6 do manipulador Standard). Se algo não bate certo (dicionário que não se consegue ler,
// revisão desconhecida, fluxo de referências comprimido), a deteção é incerta e o ficheiro segue
// para a API, que o recusa se for mesmo ilegível (read_error, com repetição).
import { createCipheriv, createHash } from "node:crypto";

const HEAD_BYTES = 8 * 1024;
const TAIL_BYTES = 64 * 1024;
// `/Encrypt 8 0 R` (referência indireta) ou `/Encrypt <<` (dicionário direto).
const ENCRYPT = /\/Encrypt(?:\s+(\d+)\s+(\d+)\s+R|\s*<<)/;

const latin1 = (b: Uint8Array): string =>
  Buffer.from(b.buffer, b.byteOffset, b.byteLength).toString("latin1");

const PADDING = Buffer.from(
  "28BF4E5E4E758A4164004E56FFFA01082E2E00B6D0683E802F0CA9FE6453697A",
  "hex",
);

function rc4(key: Buffer, data: Buffer): Buffer {
  const s = Uint8Array.from({ length: 256 }, (_, i) => i);
  let j = 0;
  for (let i = 0; i < 256; i++) {
    j = (j + (s[i] as number) + (key[i % key.length] as number)) & 255;
    [s[i], s[j]] = [s[j] as number, s[i] as number];
  }
  const out = Buffer.alloc(data.length);
  let a = 0;
  let b = 0;
  for (let k = 0; k < data.length; k++) {
    a = (a + 1) & 255;
    b = (b + (s[a] as number)) & 255;
    [s[a], s[b]] = [s[b] as number, s[a] as number];
    out[k] = (data[k] as number) ^ (s[((s[a] as number) + (s[b] as number)) & 255] as number);
  }
  return out;
}

const md5 = (...partes: Buffer[]): Buffer => {
  const h = createHash("md5");
  for (const p of partes) h.update(p);
  return h.digest();
};

/** Ler uma string PDF (hexadecimal <..> ou literal (..)) que começa em `i`. */
function lerString(t: string, i: number): Buffer | null {
  while (/\s/.test(t[i] ?? "")) i++;
  if (t[i] === "<" && t[i + 1] !== "<") {
    const fim = t.indexOf(">", i);
    if (fim < 0) return null;
    const hex = t.slice(i + 1, fim).replace(/\s+/g, "");
    return /^[0-9a-fA-F]*$/.test(hex) && hex.length % 2 === 0 ? Buffer.from(hex, "hex") : null;
  }
  if (t[i] !== "(") return null;
  const bytes: number[] = [];
  let nivel = 1;
  for (i++; i < t.length; i++) {
    const c = t[i] as string;
    if (c === "\\") {
      const n = t[++i] as string;
      if (/[0-7]/.test(n)) {
        let o = n;
        while (o.length < 3 && /[0-7]/.test(t[i + 1] ?? "")) o += t[++i];
        bytes.push(parseInt(o, 8) & 255);
      } else if (n === "n") bytes.push(10);
      else if (n === "r") bytes.push(13);
      else if (n === "t") bytes.push(9);
      else if (n === "b") bytes.push(8);
      else if (n === "f") bytes.push(12);
      else if (n === "\r") {
        if (t[i + 1] === "\n") i++;
      } else if (n !== "\n") bytes.push(n.charCodeAt(0) & 255);
    } else if (c === "(") {
      nivel++;
      bytes.push(40);
    } else if (c === ")") {
      if (--nivel === 0) return Buffer.from(bytes);
      bytes.push(41);
    } else bytes.push(c.charCodeAt(0) & 255);
  }
  return null;
}

function chave(t: string, nome: string): number {
  return t.search(new RegExp(`/${nome}(?![A-Za-z0-9])`));
}
function inteiro(t: string, nome: string): number | null {
  const i = chave(t, nome);
  if (i < 0) return null;
  const m = /^\s*(-?\d+)/.exec(t.slice(i + nome.length + 1, i + nome.length + 30));
  return m ? Number(m[1]) : null;
}
function texto(t: string, nome: string): Buffer | null {
  const i = chave(t, nome);
  return i < 0 ? null : lerString(t, i + nome.length + 1);
}

/** Algoritmo 2.B (revisão 6): hash endurecido. */
function hash2B(password: Buffer, sal: Buffer, udata: Buffer): Buffer {
  let k = createHash("sha256").update(password).update(sal).update(udata).digest();
  let e: Buffer = Buffer.from([0]);
  for (let i = 0; i < 64 || (e[e.length - 1] as number) > i - 32; i++) {
    const unidade = Buffer.concat([password, k, udata]);
    const k1 = Buffer.concat(Array.from({ length: 64 }, () => unidade));
    const cifra = createCipheriv("aes-128-cbc", k.subarray(0, 16), k.subarray(16, 32));
    cifra.setAutoPadding(false);
    e = Buffer.concat([cifra.update(k1), cifra.final()]);
    let soma = 0;
    for (let b = 0; b < 16; b++) soma += e[b] as number;
    const alg = ["sha256", "sha384", "sha512"][soma % 3] as string;
    k = createHash(alg).update(e).digest();
  }
  return k.subarray(0, 32);
}

/**
 * true: a palavra-passe de utilizador vazia NÃO abre o PDF (verificado).
 * false: abre (só owner password), não está cifrado, ou a deteção é incerta.
 */
function exigePalavraPasse(todo: string, dict: string): boolean {
  if (!/\/Filter\s*\/Standard/.test(dict)) return false;
  const r = inteiro(dict, "R");
  const o = texto(dict, "O");
  const u = texto(dict, "U");
  if (r === null || !o || !u) return false;
  const vazia = Buffer.alloc(0);
  if (r === 5 || r === 6) {
    if (u.length < 48) return false;
    const sal = u.subarray(32, 40);
    const esperado = u.subarray(0, 32);
    const h =
      r === 5 ? createHash("sha256").update(vazia).update(sal).digest() : hash2B(vazia, sal, vazia);
    return !h.equals(esperado);
  }
  if (r < 2 || r > 4 || o.length < 32 || u.length < 16) return false;
  const p = inteiro(dict, "P");
  if (p === null) return false;
  const idPos = todo.search(/\/ID\s*\[/);
  const id = idPos < 0 ? vazia : lerString(todo, todo.indexOf("[", idPos) + 1);
  if (id === null) return false;
  const semMeta = /\/EncryptMetadata\s+false/.test(dict);
  const bytesChave = r === 2 ? 5 : r === 3 ? Math.floor((inteiro(dict, "Length") ?? 40) / 8) : 16;
  if (bytesChave < 5 || bytesChave > 16) return false;
  const pBuf = Buffer.alloc(4);
  pBuf.writeInt32LE(p);
  let k = md5(
    PADDING,
    o.subarray(0, 32),
    pBuf,
    id,
    ...(r >= 4 && semMeta ? [Buffer.from([255, 255, 255, 255])] : []),
  );
  if (r >= 3) for (let i = 0; i < 50; i++) k = md5(k.subarray(0, bytesChave));
  k = k.subarray(0, bytesChave);
  if (r === 2) return !rc4(k, PADDING).equals(u.subarray(0, 32));
  let x = rc4(k, md5(PADDING, id));
  for (let i = 1; i <= 19; i++) x = rc4(Buffer.from(k.map((b) => b ^ i)), x);
  return !x.equals(u.subarray(0, 16));
}

export function isPasswordProtectedPdf(bytes: Uint8Array): boolean {
  if (latin1(bytes.subarray(0, 5)) !== "%PDF-") return false;
  const head = latin1(bytes.subarray(0, Math.min(HEAD_BYTES, bytes.length)));
  const tail = latin1(bytes.subarray(Math.max(0, bytes.length - TAIL_BYTES)));
  // Ver só as duas janelas evita falsos positivos com a palavra no conteúdo das páginas.
  const m = ENCRYPT.exec(tail) ?? ENCRYPT.exec(head);
  if (!m) return false;
  try {
    const todo = latin1(bytes);
    let dict: string;
    if (m[1] === undefined) {
      const janela = tail.includes(m[0]) ? tail : head;
      dict = janela.slice(janela.indexOf(m[0]));
    } else {
      const obj = new RegExp(`(?:^|[\\s>])${m[1]}\\s+${m[2]}\\s+obj\\b`).exec(todo);
      if (!obj) return false;
      const ini = obj.index + obj[0].length;
      const fim = todo.indexOf("endobj", ini);
      dict = todo.slice(ini, fim < 0 ? ini + 4096 : fim);
    }
    return exigePalavraPasse(todo, dict);
  } catch {
    return false;
  }
}
