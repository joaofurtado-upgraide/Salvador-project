// Ligação assinada do dossiê (HMAC-SHA256, 15 minutos): `<id>.<validade em segundos>.<assinatura>`.
// A própria ligação é a autorização; quem a tem pode descarregar esse PDF até expirar.
import { createHmac, timingSafeEqual } from "node:crypto";

export const DOSSIER_LINK_TTL_MS = 15 * 60 * 1000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

function assinar(key: string, payload: string): Buffer {
  return createHmac("sha256", key).update(payload).digest();
}

export function signDossierToken(
  key: string,
  dossierId: string,
  now: Date,
): { token: string; expiresAt: Date } {
  const expiresAt = new Date(now.getTime() + DOSSIER_LINK_TTL_MS);
  const payload = `${dossierId}.${Math.floor(expiresAt.getTime() / 1000)}`;
  return { token: `${payload}.${assinar(key, payload).toString("base64url")}`, expiresAt };
}

/** O id do dossiê, ou null se a assinatura não bate certo, o formato é inválido ou expirou. */
export function verifyDossierToken(key: string, token: string, now: Date): string | null {
  const partes = token.split(".");
  if (partes.length !== 3) return null;
  const [id, exp, sig] = partes as [string, string, string];
  if (!UUID.test(id) || !/^\d{1,12}$/.test(exp)) return null;
  const esperada = assinar(key, `${id}.${exp}`);
  const recebida = Buffer.from(sig, "base64url");
  // Comparação em tempo constante; o comprimento da assinatura não é segredo.
  if (recebida.length !== esperada.length || !timingSafeEqual(recebida, esperada)) return null;
  return Number(exp) * 1000 > now.getTime() ? id : null;
}
