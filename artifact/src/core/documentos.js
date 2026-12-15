// Documentos: rótulos de estado/tipo e verificação do ficheiro antes de o enviar.
import { bytesLegiveis } from "./formatar.js";

export const LIMITE_UPLOAD_BYTES = 16 * 1024 * 1024;
/** Sem `fileArgs` o base64 cabe só até 1 MiB de input. */
export const LIMITE_BASE64_INLINE = 1024 * 1024;

export const TIPOS_ACEITES = [
  "application/pdf",
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/heic",
  "image/heif",
];

export const MENSAGEM_ATALHO =
  "Este ficheiro é demasiado grande para enviar daqui. Usa o Atalho «Guardar no Health Hub» no iPhone.";

const ESTADOS = {
  unread: { rotulo: "Por ler", classe: "est-neutro" },
  pending: { rotulo: "Lido, por confirmar", classe: "est-atencao" },
  confirmed: { rotulo: "Confirmado", classe: "est-ok" },
  rejected: { rotulo: "Rejeitado", classe: "est-neutro" },
  read_error: { rotulo: "Não foi possível ler", classe: "est-erro" },
};

/** Estado de um documento (ou nota, que não tem estado). */
export function estadoDocumento(doc) {
  if (doc.kind === "note" || doc.status === null || doc.status === undefined) {
    return { rotulo: "Nota", classe: "est-neutro" };
  }
  return ESTADOS[doc.status] ?? { rotulo: "Por ler", classe: "est-neutro" };
}

const TIPOS = {
  analises: "Análises",
  nota: "Nota",
  relatorio_medico: "Relatório médico",
};

export function tipoDocumento(tipo) {
  if (!tipo) return "Documento";
  return TIPOS[tipo] ?? tipo.replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase());
}

/** Resumo dos marcadores de um documento: de onde vêm e quantos estão fora da referência. */
export function resumoMarcadores(doc) {
  if (!doc.markers_source || doc.marker_count === 0) return "";
  const n = doc.marker_count;
  const fora = doc.out_of_range_count;
  const base = `${n} ${n === 1 ? "marcador" : "marcadores"}`;
  const foraTxt = fora > 0 ? `, ${fora} fora da referência` : "";
  const origem =
    doc.markers_source === "extraidos" ? " (lidos automaticamente, por confirmar)" : "";
  return `${base}${foraTxt}${origem}`;
}

/** Verifica o ficheiro antes do envio. Devolve `null` se estiver bem, ou o motivo em PT. */
export function validarFicheiro(ficheiro, { limite = LIMITE_UPLOAD_BYTES } = {}) {
  if (!ficheiro) return "Não escolheste nenhum ficheiro.";
  if (ficheiro.size === 0) return "O ficheiro está vazio.";
  if (ficheiro.size > limite) {
    return `${MENSAGEM_ATALHO} (${bytesLegiveis(ficheiro.size)}; o máximo é ${bytesLegiveis(limite)}.)`;
  }
  const tipo = (ficheiro.type || "").toLowerCase();
  if (tipo && !TIPOS_ACEITES.includes(tipo)) {
    return "Só aceito PDF ou fotografias (JPEG, PNG, WebP, HEIC).";
  }
  return null;
}

/** Só se abrem ligações https vindas dos dados. */
export function ligacaoSegura(url) {
  return typeof url === "string" && /^https:\/\//i.test(url);
}
