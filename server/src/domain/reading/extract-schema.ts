// O que o LLM devolve por documento (saída estruturada). Só transcreve: nunca converte nem calcula.
import { z } from "zod";

export const DOC_TYPES = [
  "analises",
  "relatorio_medico",
  "receita",
  "exame_imagem",
  "outro",
] as const;

export const llmMarkerSchema = z.object({
  printed_name: z.string().describe("Nome do marcador tal como está impresso."),
  key: z
    .string()
    .nullable()
    .describe("Chave do dicionário, exatamente como na lista; null se não houver correspondência."),
  printed_value: z.string().describe("Valor tal como impresso, sem o comparador (ex.: 5,3)."),
  value: z.number().nullable().describe("Valor numérico; null se o resultado for qualitativo."),
  comparator: z.enum(["<", ">"]).nullable().describe("Comparador impresso junto ao valor."),
  unit: z.string().nullable().describe("Unidade impressa, tal e qual."),
  ref_printed: z.string().nullable().describe("Referência impressa, tal e qual."),
  ref_low: z.number().nullable(),
  ref_high: z.number().nullable(),
  lab_flag: z.string().nullable().describe("Sinal do laboratório (H, L, *, Alto, Baixo...)."),
  collected_on: z.string().nullable().describe("Data da colheita desta linha (AAAA-MM-DD)."),
  page: z.number().nullable(),
  legibility: z.enum(["boa", "duvidosa"]),
});
export type LlmMarker = z.infer<typeof llmMarkerSchema>;

export const llmExtractionSchema = z.object({
  doc_type: z.enum(DOC_TYPES),
  language: z.string().describe("Língua do documento (código ISO 639-1)."),
  lab: z.string().nullable().describe("Laboratório ou clínica."),
  doctor: z.string().nullable(),
  specialty: z.string().nullable(),
  doc_date: z.string().nullable().describe("Data do documento (AAAA-MM-DD)."),
  summary_pt: z.string().describe("Resumo factual em português de Portugal."),
  tags: z.array(z.string()),
  transcription: z.string().describe("Transcrição do texto do documento."),
  markers: z.array(llmMarkerSchema),
});
export type LlmExtraction = z.infer<typeof llmExtractionSchema>;
