// `build_dossier`: gera o PDF no servidor, guarda-o em derivados.dossier e devolve uma ligação
// assinada de 15 minutos. Escrita sem efeito clínico: só cria um derivado (auditoria sem valores).
import { createHash } from "node:crypto";
import { runWrite } from "../audit.js";
import { DomainError } from "../errors.js";
import { log } from "../../log.js";
import type { Db, Queryable } from "../../db/db.js";
import { agora, type Ctx } from "../types.js";
import { collectDossierData, dossierInput, type DossierSection } from "./data.js";
import type { DossierLanguage } from "./i18n.js";
import { signDossierToken, verifyDossierToken } from "./link.js";
import { renderDossierPdf } from "./pdf.js";

/** Tamanho máximo do PDF (igual ao check da tabela). */
export const MAX_DOSSIER_BYTES = 8 * 1024 * 1024;

export interface DossierConfig {
  /** DOSSIER_LINK_KEY; sem ela não há dossiê. */
  linkKey: string | undefined;
  /** Base pública da api (https://<PUBLIC_HOSTNAMES>), sem barra final. */
  baseUrl: string | undefined;
}

export interface BuildDossierResult {
  dossier_id: string;
  url: string;
  expires_at: string;
  language: DossierLanguage;
  from: string;
  to: string;
  sections: DossierSection[];
  bytes: number;
  message_pt: string;
}

export function buildDossier(
  db: Db,
  ctx: Ctx,
  cfg: DossierConfig,
  input: unknown,
): Promise<BuildDossierResult> {
  return runWrite<typeof dossierInput, BuildDossierResult>(
    db,
    ctx,
    {
      action: "build_dossier",
      entity: "dossier",
      schema: dossierInput,
      entityIdOf: (i) => i.doctor_id ?? null,
      async run(tx, i) {
        if (cfg.linkKey && !cfg.baseUrl) {
          throw new DomainError(
            "INVALID_STATE",
            "O dossiê não tem endereço público para a ligação (falta PUBLIC_HOSTNAMES no servidor). Pede ao João para o configurar.",
          );
        }
        if (!cfg.linkKey || !cfg.baseUrl) {
          throw new DomainError(
            "INVALID_STATE",
            "O dossiê ainda não está configurado no servidor (falta DOSSIER_LINK_KEY). Pede ao João para o configurar.",
          );
        }
        const now = agora(ctx);
        // As leituras vão pelo pool (uma ligação por consulta): numa transação só há uma ligação.
        const data = await collectDossierData(db, i, now);
        const pdf = await renderDossierPdf(data);
        if (pdf.length > MAX_DOSSIER_BYTES) {
          throw new DomainError(
            "INVALID_STATE",
            "O dossiê ficou demasiado grande. Pede um período mais curto ou menos secções.",
          );
        }
        // Dossiês antigos: a ligação vale 15 minutos, não há razão para guardar mais de um dia.
        await tx.query("delete from derivados.dossier where created_at < now() - interval '1 day'");
        const r = await tx.query<{ id: string }>(
          `insert into derivados.dossier
             (language, from_day, to_day, sections, doctor_id, bytes, sha256, pdf)
           values ($1, $2, $3, $4, $5, $6, $7, $8) returning id`,
          [
            data.language,
            data.cover.from,
            data.cover.to,
            data.sections,
            data.cover.doctor?.id ?? null,
            pdf.length,
            createHash("sha256").update(pdf).digest("hex"),
            pdf,
          ],
        );
        const id = (r.rows[0] as { id: string }).id;
        const { token, expiresAt } = signDossierToken(cfg.linkKey, id, now);
        return {
          result: {
            dossier_id: id,
            url: `${cfg.baseUrl}/v1/dossier/${token}`,
            expires_at: expiresAt.toISOString(),
            language: data.language,
            from: data.cover.from,
            to: data.cover.to,
            sections: data.sections,
            bytes: pdf.length,
            message_pt:
              "Dossiê gerado, só com dados e a origem de cada um. A ligação vale 15 minutos.",
          },
          entityId: id,
          fields: [
            "language",
            "from_day",
            "to_day",
            "sections",
            "bytes",
            "sha256",
            "pdf",
            ...(data.cover.doctor ? ["doctor_id"] : []),
          ],
        };
      },
    },
    input,
  );
}

export interface ServedDossier {
  pdf: Buffer;
  language: DossierLanguage;
  to_day: string;
}

/** Valida a ligação (HMAC, validade) e lê o PDF; null se algo falhar (o pedido recebe sempre 404). */
export async function readDossierByToken(
  q: Queryable,
  linkKey: string | undefined,
  token: string,
  now: Date,
): Promise<ServedDossier | null> {
  if (!linkKey) return null;
  const id = verifyDossierToken(linkKey, token, now);
  if (!id) return null;
  const r = await q.query<{
    pdf: Buffer;
    sha256: string;
    language: DossierLanguage;
    to_day: string;
  }>(
    `select pdf, sha256, language, to_char(to_day, 'YYYY-MM-DD') as to_day
       from derivados.dossier where id = $1`,
    [id],
  );
  const linha = r.rows[0];
  if (!linha) return null;
  // Integridade: o PDF servido tem de ser o que foi gravado. Registo só com o resultado, sem dados.
  if (createHash("sha256").update(linha.pdf).digest("hex") !== linha.sha256) {
    log.error("dossier.integrity_failed", { result: "sha256_mismatch" });
    return null;
  }
  return { pdf: linha.pdf, language: linha.language, to_day: linha.to_day };
}
