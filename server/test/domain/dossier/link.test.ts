import { describe, expect, it } from "vitest";
import {
  DOSSIER_LINK_TTL_MS,
  signDossierToken,
  verifyDossierToken,
} from "../../../src/domain/dossier/link.js";

const KEY = "k".repeat(40);
const ID = "3f6c1b0e-5b0a-4a53-9c1d-7a2f9a0b1c2d";
const AGORA = new Date("2026-12-14T10:00:00Z");

describe("ligação assinada do dossiê", () => {
  it("valida a ligação recém-criada e devolve o id", () => {
    const { token, expiresAt } = signDossierToken(KEY, ID, AGORA);
    expect(expiresAt.getTime() - AGORA.getTime()).toBe(DOSSIER_LINK_TTL_MS);
    expect(DOSSIER_LINK_TTL_MS).toBe(15 * 60 * 1000);
    expect(verifyDossierToken(KEY, token, AGORA)).toBe(ID);
    expect(verifyDossierToken(KEY, token, new Date(AGORA.getTime() + 14 * 60_000))).toBe(ID);
  });

  it("expira aos 15 minutos", () => {
    const { token } = signDossierToken(KEY, ID, AGORA);
    expect(verifyDossierToken(KEY, token, new Date(AGORA.getTime() + 15 * 60_000))).toBeNull();
  });

  it("recusa chave errada, assinatura adulterada, validade ou id trocados e lixo", () => {
    const { token } = signDossierToken(KEY, ID, AGORA);
    const [id, exp, sig] = token.split(".") as [string, string, string];
    expect(verifyDossierToken("outra-chave-".repeat(4), token, AGORA)).toBeNull();
    expect(verifyDossierToken(KEY, `${id}.${exp}.${sig.slice(0, -2)}AA`, AGORA)).toBeNull();
    expect(verifyDossierToken(KEY, `${id}.${Number(exp) + 600}.${sig}`, AGORA)).toBeNull();
    expect(
      verifyDossierToken(KEY, `00000000-0000-4000-8000-000000000000.${exp}.${sig}`, AGORA),
    ).toBeNull();
    for (const lixo of ["", "x", "a.b", `${id}.${exp}`, `${id}.${exp}.${sig}.x`, `${id}..${sig}`]) {
      expect(verifyDossierToken(KEY, lixo, AGORA)).toBeNull();
    }
  });
});
