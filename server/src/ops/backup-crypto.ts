// Encriptação dos backups em streaming: AES-256-GCM em blocos, cada um autenticado.
//
// Formato do ficheiro: "HHBK" | versão (1) | prefixo do iv (8, aleatório) | blocos.
// Bloco: comprimento do texto cifrado (4, big-endian) | texto cifrado | tag (16).
// O iv de cada bloco é o prefixo + o contador do bloco (4, big-endian). O AAD leva o contador e
// uma marca de "último bloco", por isso reordenar, cortar ou acrescentar blocos falha a autenticação.
// Cada bloco é autenticado antes de sair, por isso o restauro nunca recebe bytes adulterados.
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { Transform, type TransformCallback } from "node:stream";
import { OperatorError } from "../domain/errors.js";
import { isValidEncryptionKey } from "../oauth/crypto.js";

const MAGIC = Buffer.from("HHBK");
const VERSAO = 1;
const PREFIXO = 8;
const TAG = 16;
const CABECALHO = MAGIC.length + 1 + PREFIXO;
/** Tamanho do bloco em claro (1 MiB): a memória usada não depende do tamanho do dump. */
export const BLOCO = 1024 * 1024;

export class BackupCryptoError extends Error {
  readonly code = "backup_decrypt_failed";
  constructor() {
    super("O backup está corrompido, foi adulterado ou a chave não é a certa.");
    this.name = "BackupCryptoError";
  }
}

export function parseBackupKey(valor: string | undefined): Buffer {
  if (valor === undefined || !isValidEncryptionKey(valor)) {
    throw new OperatorError(
      "Falta BACKUP_ENCRYPTION_KEY ou não tem 32 bytes em base64 (gerar com: openssl rand -base64 32).",
    );
  }
  return Buffer.from(valor, "base64");
}

function ivDe(prefixo: Buffer, contador: number): Buffer {
  const c = Buffer.alloc(4);
  c.writeUInt32BE(contador);
  return Buffer.concat([prefixo, c]);
}

function aadDe(contador: number, ultimo: boolean): Buffer {
  const a = Buffer.alloc(5);
  a.writeUInt32BE(contador);
  a[4] = ultimo ? 1 : 0;
  return a;
}

/** Junta pedaços e devolve blocos de tamanho fixo (o último pode ser mais pequeno, ou vazio). */
abstract class PorBlocos extends Transform {
  private pendente: Buffer[] = [];
  private pendenteBytes = 0;

  protected abstract tamanhoBloco(): number | null;
  protected abstract bloco(dados: Buffer, ultimo: boolean): Buffer | undefined;

  override _transform(chunk: Buffer, _enc: BufferEncoding, cb: TransformCallback): void {
    try {
      this.pendente.push(chunk);
      this.pendenteBytes += chunk.length;
      for (;;) {
        const n = this.tamanhoBloco();
        if (n === null || this.pendenteBytes <= n) break; // guarda sempre o último para marcar o fim
        const todo = Buffer.concat(this.pendente);
        const saida = this.bloco(todo.subarray(0, n), false);
        const resto = todo.subarray(n);
        this.pendente = [resto];
        this.pendenteBytes = resto.length;
        if (saida) this.push(saida);
      }
      cb();
    } catch (erro) {
      cb(erro as Error);
    }
  }

  override _flush(cb: TransformCallback): void {
    try {
      const saida = this.bloco(Buffer.concat(this.pendente), true);
      if (saida) this.push(saida);
      cb();
    } catch (erro) {
      cb(erro as Error);
    }
  }
}

class Encriptador extends PorBlocos {
  private contador = 0;
  private readonly prefixo = randomBytes(PREFIXO);
  private cabecalhoEnviado = false;
  constructor(private readonly chave: Buffer) {
    super();
  }
  protected tamanhoBloco(): number {
    return BLOCO;
  }
  protected bloco(dados: Buffer, ultimo: boolean): Buffer {
    const cifra = createCipheriv("aes-256-gcm", this.chave, ivDe(this.prefixo, this.contador));
    cifra.setAAD(aadDe(this.contador, ultimo));
    const cifrado = Buffer.concat([cifra.update(dados), cifra.final()]);
    this.contador += 1;
    const comp = Buffer.alloc(4);
    comp.writeUInt32BE(cifrado.length);
    const corpo = Buffer.concat([comp, cifrado, cifra.getAuthTag()]);
    if (this.cabecalhoEnviado) return corpo;
    this.cabecalhoEnviado = true;
    return Buffer.concat([MAGIC, Buffer.from([VERSAO]), this.prefixo, corpo]);
  }
}

/** Transform que encripta o que lhe chega, em streaming. */
export function encryptStream(chave: Buffer): Transform {
  return new Encriptador(chave);
}

/** Transform que desencripta e autentica bloco a bloco; falha com `backup_decrypt_failed`. */
export function decryptStream(chave: Buffer): Transform {
  let buf: Buffer = Buffer.alloc(0);
  let prefixo: Buffer | undefined;
  let contador = 0;
  let acabou = false;
  const tentar = (t: Transform, fim: boolean): void => {
    if (!prefixo) {
      if (buf.length < CABECALHO) {
        if (fim) throw new BackupCryptoError();
        return;
      }
      if (!buf.subarray(0, MAGIC.length).equals(MAGIC) || buf[MAGIC.length] !== VERSAO) {
        throw new BackupCryptoError();
      }
      prefixo = Buffer.from(buf.subarray(MAGIC.length + 1, CABECALHO));
      buf = buf.subarray(CABECALHO);
    }
    for (;;) {
      if (buf.length < 4) break;
      const comp = buf.readUInt32BE(0);
      if (comp > BLOCO) throw new BackupCryptoError();
      const total = 4 + comp + TAG;
      if (buf.length < total) break;
      const cifrado = buf.subarray(4, 4 + comp);
      const tag = buf.subarray(4 + comp, total);
      const resto = buf.subarray(total);
      // É o último bloco se não há mais nada depois dele (e o fluxo acabou).
      const ultimo = fim && resto.length === 0;
      if (!fim && resto.length === 0) break; // ainda não sabemos se é o último
      const decifra = createDecipheriv("aes-256-gcm", chave, ivDe(prefixo, contador));
      decifra.setAAD(aadDe(contador, ultimo));
      decifra.setAuthTag(tag);
      try {
        t.push(Buffer.concat([decifra.update(cifrado), decifra.final()]));
      } catch {
        throw new BackupCryptoError();
      }
      contador += 1;
      buf = resto;
      if (ultimo) acabou = true;
    }
  };
  // Bytes recebidos e ainda não juntados: só se junta (uma vez) quando já há o bastante para avançar,
  // em vez de copiar tudo a cada pedaço (que seria quadrático por bloco).
  let pendentes: Buffer[] = [];
  let pendentesBytes = 0;
  let necessario = CABECALHO;
  const juntar = (): void => {
    if (pendentes.length === 0) return;
    buf =
      buf.length === 0 && pendentes.length === 1
        ? (pendentes[0] as Buffer)
        : Buffer.concat([buf, ...pendentes]);
    pendentes = [];
    pendentesBytes = 0;
  };
  /** Bytes que têm de existir antes de valer a pena tentar outra vez (+1: saber se o bloco é o último). */
  const proximoLimite = (): number => {
    if (!prefixo) return CABECALHO;
    if (buf.length < 4) return 4;
    const comp = buf.readUInt32BE(0);
    if (comp > BLOCO) throw new BackupCryptoError();
    return 4 + comp + TAG + 1;
  };
  return new Transform({
    transform(chunk: Buffer, _enc, cb) {
      try {
        pendentes.push(chunk);
        pendentesBytes += chunk.length;
        if (buf.length + pendentesBytes < necessario) return cb();
        juntar();
        tentar(this, false);
        necessario = proximoLimite();
        cb();
      } catch (erro) {
        cb(erro as Error);
      }
    },
    flush(cb) {
      try {
        juntar();
        tentar(this, true);
        if (!acabou || buf.length > 0) throw new BackupCryptoError();
        cb();
      } catch (erro) {
        cb(erro as Error);
      }
    },
  });
}
