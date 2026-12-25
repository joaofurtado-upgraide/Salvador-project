import { z } from "zod";
import { DOSSIER_SECTIONS, dossierInput, getDossierData } from "../../domain/dossier/data.js";
import { DOSSIER_LANGUAGES } from "../../domain/dossier/i18n.js";
import { MEASUREMENT_TYPES } from "../../domain/measurements.js";
import { defineReadTool, toolNow } from "../registry.js";
import { parseOrDomainError } from "../validate.js";

const nulo = (t: z.ZodType) => t.nullable();
const mudanca = z.enum(["start", "dose", "time", "form", "food", "reminder", "stop", "resume"]);

const medicacao = z.object({
  name: z.string(),
  dose: nulo(z.string()),
  schedule: nulo(z.string()),
  started_on: nulo(z.string()),
  stopped_on: nulo(z.string()),
});

export const getDossierDataTool = defineReadTool({
  name: "get_dossier_data",
  title: "Dados do dossiê",
  description:
    "Junta os dados do dossiê para o médico, todos de SQL, cada um com a origem: capa (idade, médico), " +
    "medicação e suplementos atuais com as mudanças do período, análises por data e laboratório (valor, unidade, " +
    "referência e estado face à referência do laboratório), Whoop e Oura em médias mensais por métrica e por marca " +
    "(scores de marca nunca misturados) e medições. Serve para propor as secções ao utilizador antes de build_dossier. " +
    "Omissão: últimos 12 meses e todas as secções. A língua vem do pedido, senão do médico (doctor_id), senão pt. " +
    "Só dados: sem interpretação. Se truncated for true, esta resposta foi cortada para caber (ficaram as colheitas e medições mais recentes); o PDF não tem esse corte, só um teto de 5000 medições por tipo e 2000 mudanças de suplementos, e avisa onde o aplica.",
  phase: "v1",
  inputSchema: dossierInput,
  outputSchema: z.object({
    language: z.enum(DOSSIER_LANGUAGES),
    sections: z.array(z.enum(DOSSIER_SECTIONS)),
    truncated: z.boolean(),
    cover: z.object({
      patient_name: nulo(z.string()),
      age: nulo(z.number()),
      specialty: nulo(z.string()),
      doctor: nulo(
        z.object({
          id: z.string(),
          name: z.string(),
          specialty: nulo(z.string()),
          clinic: nulo(z.string()),
        }),
      ),
      from: z.string(),
      to: z.string(),
      generated_on: z.string(),
    }),
    medication: z.object({ current: z.array(medicacao), changes: z.array(medicacao) }).optional(),
    supplements: z
      .object({
        changes_truncated: z.boolean(),
        current: z.array(
          z.object({
            name: z.string(),
            dose: z.string(),
            form: nulo(z.string()),
            with_food: nulo(z.boolean()),
            block: z.string(),
            started_on: z.string(),
          }),
        ),
        changes: z.array(
          z.object({
            effective_date: z.string(),
            supplement: z.string(),
            change_type: mudanca,
            field: nulo(z.string()),
            before: nulo(z.string()),
            after: nulo(z.string()),
          }),
        ),
      })
      .optional(),
    labs: z
      .array(
        z.object({
          collected_on: z.string(),
          lab: nulo(z.string()),
          rows: z.array(
            z.object({
              marker: z.string(),
              loinc: nulo(z.string()),
              value: nulo(z.number()),
              value_text: nulo(z.string()),
              comparator: nulo(z.enum(["<", ">"])),
              unit: nulo(z.string()),
              ref_low: nulo(z.number()),
              ref_high: nulo(z.number()),
              ref_text: nulo(z.string()),
              ref_status: z.enum(["low", "normal", "high", "unknown"]),
              origin_document: nulo(z.string()),
            }),
          ),
        }),
      )
      .optional(),
    metrics: z
      .array(
        z.object({
          key: z.string(),
          name: z.string(),
          unit: z.string(),
          kind: z.enum(["physical", "brand_score"]),
          brand: nulo(z.enum(["whoop", "oura"])),
          months: z.array(
            z.object({
              month: z.string(),
              whoop: nulo(z.number()),
              oura: nulo(z.number()),
              value: nulo(z.number()),
              days_with_data: z.number(),
            }),
          ),
        }),
      )
      .optional(),
    measurements: z
      .array(
        z.object({
          type: z.enum(MEASUREMENT_TYPES),
          count: z.number(),
          truncated: z.boolean(),
          rows: z.array(
            z.object({
              measured_on: z.string(),
              time: z.string(),
              values: z.record(z.string(), z.number()),
              origin: z.enum(["voz", "atalho", "setup"]),
            }),
          ),
        }),
      )
      .optional(),
  }),
  handler: async (input, deps) =>
    getDossierData(deps.db, parseOrDomainError(dossierInput, input), toolNow(deps)),
});
