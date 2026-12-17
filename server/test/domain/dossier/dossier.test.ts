import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildDossier } from "../../../src/domain/dossier/build.js";
import {
  collectDossierData,
  dossierInput,
  getDossierData,
  type DossierInput,
} from "../../../src/domain/dossier/data.js";
import { DOSSIER_LANGUAGES, LABELS } from "../../../src/domain/dossier/i18n.js";
import { buildDocDefinition, renderDossierPdf } from "../../../src/domain/dossier/pdf.js";
import { DomainError } from "../../../src/domain/errors.js";
import { listDoctors, upsertDoctor } from "../../../src/domain/doctors.js";
import { GUARD_PATTERNS, normalizeForGuard } from "../../../src/domain/insight/guard.js";
import { saveDailyInsight } from "../../../src/domain/insights.js";
import { getLabs } from "../../../src/domain/labs-read.js";
import { getMetrics } from "../../../src/domain/metrics-read.js";
import { generate } from "../../../src/seed/generate.js";
import { loadSeed } from "../../../src/seed/load.js";
import { createMigratedDatabase, type TestDatabase } from "../../helpers/db.js";
import { AGORA, ctx, openAppDb } from "../../helpers/domain.js";
import { recordMeasurement } from "../../../src/domain/measurements.js";
import { pdfText } from "../../helpers/pdf-text.js";

const ANCORA = "2026-12-14";
const data = generate({ seed: "teste-dossie", anchorDate: ANCORA });
const CFG = { linkKey: "k".repeat(40), baseUrl: "https://hh.example" };
const ctxDossie = { ...ctx, now: AGORA };
const FRASE = "Hoje a recuperação está acima da tua média semanal.";

let tdb: TestDatabase;
let h: ReturnType<typeof openAppDb>;
let cardioId: string;

const pedido = (extra: Record<string, unknown> = {}): DossierInput =>
  dossierInput.parse({ from: "2026-06-01", to: ANCORA, ...extra });

beforeAll(async () => {
  tdb = await createMigratedDatabase();
  h = openAppDb(tdb.appUrl);
  await loadSeed(h.db, data);
  await saveDailyInsight(h.db, ctxDossie, {
    day: ANCORA,
    sentence: FRASE,
    model: "modelo-ficticio",
    per_metric: { hrv: "A HRV ficou estável nestes três dias." },
  });
  cardioId = (await listDoctors(h.db)).find((d) => d.specialty === "cardiologia")!.id;
}, 120_000);
afterAll(async () => {
  await h.pool.end();
  await tdb.drop();
});

describe("get_dossier_data (dados de SQL, com origem)", () => {
  it("capa, medicação, suplementos, análises, métricas e medições", async () => {
    const d = await collectDossierData(h.db, pedido({ patient_name: "Utilizador Teste" }), AGORA);
    expect(d.language).toBe("pt");
    expect(d.sections).toEqual(["medication", "supplements", "labs", "metrics", "measurements"]);
    expect(d.cover).toMatchObject({
      patient_name: "Utilizador Teste",
      age: 60,
      doctor: null,
      from: "2026-06-01",
      to: ANCORA,
      generated_on: ANCORA,
    });
    expect(d.medication?.current.length).toBeGreaterThan(0);
    expect(d.supplements?.current.length).toBeGreaterThan(0);
    expect(d.supplements?.changes.length).toBeGreaterThan(0);
    expect(d.labs?.length).toBeGreaterThan(0);
    expect(d.metrics?.length).toBeGreaterThan(0);
    expect(d.measurements?.length).toBeGreaterThan(0);
    for (const g of d.labs ?? []) {
      for (const r of g.rows) expect(r.origin_document, "cada análise tem origem").toBeTruthy();
    }
    for (const g of d.measurements ?? []) {
      for (const r of g.rows) expect(["voz", "atalho", "setup"]).toContain(r.origin);
    }
  });

  it("o estado face à referência é o mesmo de get_labs (regra única)", async () => {
    const d = await collectDossierData(h.db, pedido(), AGORA);
    const labs = await getLabs(h.db, {
      view: "history",
      from: "2026-06-01",
      to: ANCORA,
    });
    const doDossie = (d.labs ?? []).flatMap((g) =>
      g.rows.map((r) => `${g.collected_on}|${r.value ?? r.value_text}|${r.ref_status}`),
    );
    const deLabs = labs.labs.map(
      (l) => `${l.collected_on}|${l.value ?? l.value_text}|${l.ref_status}`,
    );
    expect(doDossie.sort()).toEqual(deLabs.sort());
    expect(doDossie.some((x) => x.endsWith("|high") || x.endsWith("|low"))).toBe(true);
  });

  it("métricas: médias mensais por marca, scores de marca nunca misturados", async () => {
    const d = await collectDossierData(h.db, pedido(), AGORA);
    const hrv = d.metrics?.find((m) => m.key === "hrv");
    expect(hrv?.kind).toBe("physical");
    expect(hrv?.months.every((m) => m.whoop !== null && m.oura !== null && m.value === null)).toBe(
      true,
    );
    const ref = await getMetrics(
      h.db,
      { metrics: ["hrv"], from: "2026-06-01", to: ANCORA, granularity: "month" },
      AGORA,
    );
    expect(hrv?.months.map((m) => [m.month, m.whoop, m.oura])).toEqual(
      ref.metrics[0]?.series.map((p) => [p.period_start.slice(0, 7), p.whoop, p.oura]),
    );
    const rec = d.metrics?.find((m) => m.key === "whoop_recovery");
    expect(rec).toMatchObject({ kind: "brand_score", brand: "whoop" });
    expect(rec?.months.every((m) => m.whoop === null && m.oura === null && m.value !== null)).toBe(
      true,
    );
    const ready = d.metrics?.find((m) => m.key === "oura_readiness");
    expect(ready?.brand).toBe("oura");
  });

  it("a língua vem do pedido, senão do médico, senão pt; médico inexistente falha", async () => {
    const a = await collectDossierData(h.db, pedido({ doctor_id: cardioId }), AGORA);
    expect(a.language).toBe("en");
    expect(a.cover.doctor).toMatchObject({ id: cardioId, specialty: "cardiologia" });
    expect(a.cover.specialty).toBe("cardiologia");
    const b = await collectDossierData(
      h.db,
      pedido({ doctor_id: cardioId, language: "fr" }),
      AGORA,
    );
    expect(b.language).toBe("fr");
    const c = await collectDossierData(h.db, pedido({ specialty: "nefrologia" }), AGORA);
    expect([c.language, c.cover.specialty]).toEqual(["pt", "nefrologia"]);
    await expect(
      collectDossierData(
        h.db,
        pedido({ doctor_id: "00000000-0000-4000-8000-000000000000" }),
        AGORA,
      ),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("só as secções pedidas; por omissão os últimos 12 meses", async () => {
    const d = await getDossierData(h.db, dossierInput.parse({ sections: ["labs"] }), AGORA);
    expect(Object.keys(d).sort()).toEqual(
      ["cover", "labs", "language", "sections", "truncated"].sort(),
    );
    expect(d.cover.to).toBe(ANCORA);
    expect(d.cover.from).toBe("2025-12-15");
    expect(d.truncated).toBe(false);
  });

  it("valida o intervalo", () => {
    expect(dossierInput.safeParse({ from: "2026-02-01", to: "2026-01-01" }).success).toBe(false);
    expect(dossierInput.safeParse({ from: "2020-01-01", to: "2026-01-01" }).success).toBe(false);
    expect(dossierInput.safeParse({ sections: [] }).success).toBe(false);
    expect(dossierInput.safeParse({ x: 1 }).success).toBe(false);
  });
});

describe("PDF do dossiê", () => {
  it("é um PDF com acentos, tabelas, origem e médico, na língua do médico", async () => {
    const d = await collectDossierData(
      h.db,
      pedido({ doctor_id: cardioId, patient_name: "Ana Conceição" }),
      AGORA,
    );
    const pdf = await renderDossierPdf(d);
    expect(pdf.subarray(0, 5).toString("latin1")).toBe("%PDF-");
    const t = await pdfText(pdf);
    expect(t).toContain(LABELS.en.title);
    expect(t).toContain(LABELS.en.sectionLabs);
    expect(t).toContain("Dr. Exemplo Cardio");
    expect(t).toContain("Ana Conceição");
    expect(t).toContain(LABELS.en.refHigh);
    expect(t).toContain("Hemoglobina");
    expect(t).toContain(LABELS.en.brandWhoop);
  });

  it("em português, os acentos saem corretos", async () => {
    const d = await collectDossierData(h.db, pedido(), AGORA);
    const t = await pdfText(await renderDossierPdf(d));
    for (const x of [
      "Dossiê de saúde",
      "Análises",
      "Medicação",
      "Frequência cardíaca em repouso",
      "Manhã",
    ]) {
      expect(t, x).toContain(x);
    }
  });

  it("o mesmo conteúdo dá o mesmo PDF", async () => {
    const d = await collectDossierData(h.db, pedido({ sections: ["medication"] }), AGORA);
    const [a, b] = await Promise.all([renderDossierPdf(d), renderDossierPdf(d)]);
    expect(a.equals(b)).toBe(true);
    expect(buildDocDefinition(d).info?.creationDate?.toISOString()).toBe(`${ANCORA}T12:00:00.000Z`);
  });

  it("G5: sem palavras da guarda da frase do dia nem texto de derivados.daily_insight (todas as línguas)", async () => {
    const insights = await h.db.query<{ sentence: string; per_metric: Record<string, string> }>(
      "select sentence, per_metric from derivados.daily_insight",
    );
    const proibidos = insights.rows.flatMap((r) => [r.sentence, ...Object.values(r.per_metric)]);
    expect(proibidos).toContain(FRASE);
    for (const language of DOSSIER_LANGUAGES) {
      const d = await collectDossierData(h.db, pedido({ language }), AGORA);
      const t = await pdfText(await renderDossierPdf(d));
      expect(t.length).toBeGreaterThan(2000);
      const normal = normalizeForGuard(t);
      for (const p of GUARD_PATTERNS) {
        expect(p.re.exec(normal)?.[0], `${language}: ${p.code}`).toBeUndefined();
      }
      const limpo = t.replace(/\s+/g, " ");
      for (const frase of proibidos) {
        expect(limpo, language).not.toContain(frase);
        expect(limpo, language).not.toContain("recuperação está acima");
      }
    }
  });
});

describe("build_dossier", () => {
  it("guarda o PDF como derivado, devolve a ligação assinada e audita só nomes de campos", async () => {
    const r = await buildDossier(h.db, ctxDossie, CFG, {
      from: "2026-06-01",
      to: ANCORA,
      doctor_id: cardioId,
      patient_name: "Segredo Pessoal",
    });
    expect(r.language).toBe("en");
    expect(r.url).toMatch(
      /^https:\/\/hh\.example\/v1\/dossier\/[0-9a-f-]{36}\.\d+\.[A-Za-z0-9_-]+$/,
    );
    expect(r.expires_at).toBe("2026-12-14T10:15:00.000Z");
    const linha = await h.db.query<{
      bytes: number;
      language: string;
      pdf: Buffer;
      doctor_id: string;
    }>("select bytes, language, pdf, doctor_id from derivados.dossier where id = $1", [
      r.dossier_id,
    ]);
    expect(linha.rows[0]).toMatchObject({ language: "en", doctor_id: cardioId, bytes: r.bytes });
    expect(linha.rows[0]?.pdf.length).toBe(r.bytes);
    const audit = await h.db.query<{ fields: string[]; entity_id: string }>(
      "select fields, entity_id from sistema.audit_log where action = 'build_dossier' order by id desc limit 1",
    );
    expect(audit.rows[0]?.entity_id).toBe(r.dossier_id);
    expect(JSON.stringify(audit.rows[0])).not.toContain("Segredo");
    expect(audit.rows[0]?.fields).toContain("pdf");
    // O nome só aparece na capa do PDF; nunca na auditoria.
    expect(await pdfText(linha.rows[0]!.pdf)).toContain("Segredo Pessoal");
  });

  it("sem DOSSIER_LINK_KEY responde com erro claro e não grava nada", async () => {
    const antes = await h.db.query<{ n: string }>(
      "select count(*)::text as n from derivados.dossier",
    );
    const e = await buildDossier(
      h.db,
      ctxDossie,
      { linkKey: undefined, baseUrl: CFG.baseUrl },
      {},
    ).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(DomainError);
    expect((e as DomainError).message).toContain("DOSSIER_LINK_KEY");
    const depois = await h.db.query<{ n: string }>(
      "select count(*)::text as n from derivados.dossier",
    );
    expect(depois.rows[0]?.n).toBe(antes.rows[0]?.n);
  });

  it("rejeita entrada inválida em português e apaga dossiês com mais de um dia", async () => {
    await expect(buildDossier(h.db, ctxDossie, CFG, { sections: [] })).rejects.toMatchObject({
      code: "VALIDATION",
    });
    await h.db.query(
      `insert into derivados.dossier (language, from_day, to_day, sections, bytes, sha256, pdf, created_at)
       values ('pt', '2026-01-01', '2026-02-01', '{labs}', 4, 'x', '\\x25504446', now() - interval '3 days')`,
    );
    await buildDossier(h.db, ctxDossie, CFG, { sections: ["medication"] });
    const velhos = await h.db.query<{ n: string }>(
      "select count(*)::text as n from derivados.dossier where created_at < now() - interval '1 day'",
    );
    expect(velhos.rows[0]?.n).toBe("0");
  });

  it("hh_app não consegue alterar um dossiê", async () => {
    const r = await buildDossier(h.db, ctxDossie, CFG, { sections: ["medication"] });
    await expect(
      h.db.query("update derivados.dossier set bytes = 1 where id = $1", [r.dossier_id]),
    ).rejects.toThrow();
  });
});

describe("médicos (para a capa)", () => {
  it("usa a clínica do médico na capa", async () => {
    const m = await upsertDoctor(h.db, ctxDossie, {
      name: "Dra. Capa",
      specialty: "dermatologia",
      language: "es",
      clinic: "Clínica Exemplo",
    });
    const d = await collectDossierData(h.db, pedido({ doctor_id: m.id }), AGORA);
    expect(d.language).toBe("es");
    expect(d.cover.doctor?.clinic).toBe("Clínica Exemplo");
    const t = await pdfText(await renderDossierPdf(d));
    expect(t).toContain("Clínica Exemplo");
  });
});

describe("sem o orçamento de tamanho das ferramentas (o PDF leva tudo até ao teto)", () => {
  it("um ano de medições diárias entra todo no dossiê e a secção não é marcada como cortada", async () => {
    const d = await collectDossierData(
      h.db,
      pedido({ from: "2026-01-01", to: ANCORA, sections: ["measurements"] }),
      AGORA,
    );
    for (const g of d.measurements ?? []) {
      expect(g.truncated).toBe(false);
      expect(g.rows.length).toBe(g.count);
    }
    const peso = d.measurements?.find((g) => g.type === "weight");
    expect(peso?.count).toBeGreaterThan(0);
  });

  it("mais de 300 medições do mesmo tipo (limite das ferramentas) entram todas", async () => {
    const base = new Date("2025-01-01T08:00:00Z");
    for (let i = 0; i < 320; i++) {
      await recordMeasurement(
        h.db,
        { ...ctx, now: AGORA },
        {
          type: "heart_rate",
          values: { bpm: 60 + (i % 30) },
          measured_at: new Date(base.getTime() + i * 3_600_000 * 20).toISOString(),
        },
      );
    }
    const d = await collectDossierData(
      h.db,
      pedido({ from: "2025-01-01", to: ANCORA, sections: ["measurements"] }),
      AGORA,
    );
    const g = d.measurements?.find((x) => x.type === "heart_rate");
    expect(g?.count).toBeGreaterThanOrEqual(320);
    expect(g?.rows.length).toBe(g?.count);
    expect(g?.truncated).toBe(false);
  });

  it("uma secção cortada pelo teto mostra o aviso no PDF (medições e mudanças de suplementos)", async () => {
    const d = await collectDossierData(
      h.db,
      pedido({ sections: ["measurements", "supplements"] }),
      AGORA,
    );
    const cortado = {
      ...d,
      measurements: (d.measurements ?? []).map((g) => ({ ...g, truncated: true })),
      supplements: d.supplements && { ...d.supplements, changes_truncated: true },
    };
    const t = await pdfText(await renderDossierPdf(cortado));
    const avisos = t.split(LABELS.pt.truncatedRows.split(" ")[0] as string).length - 1;
    expect(avisos).toBeGreaterThanOrEqual((cortado.measurements?.length ?? 0) + 1);
    const normal = await pdfText(await renderDossierPdf(d));
    expect(normal).not.toContain(LABELS.pt.truncatedRows);
  });

  it("os atuais dizem a data de referência, nas quatro línguas", async () => {
    for (const language of DOSSIER_LANGUAGES) {
      const d = await collectDossierData(h.db, pedido({ language }), AGORA);
      const t = (await pdfText(await renderDossierPdf(d))).replace(/\s+/g, " ");
      const l = LABELS[language];
      expect(t, language).toContain(`${l.currentSupplements} (${l.asOf} ${ANCORA})`);
      expect(t, language).toContain(`${l.currentMedication} (${l.asOf} ${ANCORA})`);
    }
  });

  it("sem endereço público a mensagem é própria", async () => {
    const e = await buildDossier(
      h.db,
      ctxDossie,
      { linkKey: CFG.linkKey, baseUrl: undefined },
      {},
    ).catch((x: unknown) => x);
    expect((e as DomainError).message).toContain("PUBLIC_HOSTNAMES");
  });
});
