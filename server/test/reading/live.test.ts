// Teste ao vivo: lê PDFs fictícios das análises do gerador com a API real da Anthropic.
// Só corre com LIVE_LLM=1 e ANTHROPIC_API_KEY. Fora do CI e da suite normal.
import { describe, expect, it } from "vitest";
import { buildSystemPrompt, INSTRUCTION } from "../../src/domain/reading/prompt.js";
import { prepareParts } from "../../src/domain/reading/prepare.js";
import { llmExtractionSchema } from "../../src/domain/reading/extract-schema.js";
import { READ_MAX_TOKENS } from "../../src/domain/reading/read-document.js";
import { verifyExtraction } from "../../src/domain/reading/verify.js";
import { convertMarker } from "../../src/domain/markers/units.js";
import { AnthropicLlmClient } from "../../src/llm/anthropic.js";
import { DEFAULT_READ_MODEL } from "../../src/llm/index.js";
import { labDocuments, renderLabPdf } from "../../src/seed/lab-pdf.js";

const ao_vivo = process.env["LIVE_LLM"] === "1" && Boolean(process.env["ANTHROPIC_API_KEY"]);

describe.skipIf(!ao_vivo)("leitura ao vivo (QR5)", () => {
  it(
    "100 % dos marcadores com valor, unidade e referência certos, ou assinalados",
    async () => {
      const client = new AnthropicLlmClient(process.env["ANTHROPIC_API_KEY"] as string);
      const anchor = "2026-12-14";
      for (const d of labDocuments("health-hub-staging", anchor)) {
        const pdf = await renderLabPdf(d);
        const parts = await prepareParts([{ bytes: new Uint8Array(pdf), mime: "application/pdf" }]);
        const r = await client.extract({
          model: process.env["LLM_MODEL_READ"] ?? DEFAULT_READ_MODEL,
          system: buildSystemPrompt(),
          parts,
          instruction: INSTRUCTION,
          schema: llmExtractionSchema,
          maxTokens: READ_MAX_TOKENS,
        });
        const v = verifyExtraction(r.output, { today: anchor });
        for (const esperado of d.extraction.markers) {
          const lido = v.markers.find((m) => m.marker === esperado.marker);
          expect(lido, `marcador em falta: ${esperado.marker}`).toBeDefined();
          if (!lido || lido.flags.length > 0) continue; // assinalado: o utilizador revê
          expect(lido.value).toBe(esperado.value);
          expect(lido.unit.replace(/\s/g, "")).toBe(esperado.unit.replace(/\s/g, ""));
          expect(lido.ref_low).toBe(esperado.ref_low);
          expect(lido.ref_high).toBe(esperado.ref_high);
          expect(lido.collected_on).toBe(esperado.collected_on);
          const c = convertMarker(esperado.marker, esperado.value, esperado.unit);
          if (!("error" in c)) expect(lido.value_converted).toBe(c.value);
        }
      }
    },
    15 * 60_000,
  );
});
