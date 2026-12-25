// Template do dossiê (pdfmake 0.3.x, fontes Roboto embutidas com acentos). Só tabelas e rótulos
// fixos de i18n.ts: nenhuma frase gerada e nenhuma interpretação (G5). A função `buildDocDefinition`
// é pura (os testes verificam-na sem renderizar); `renderDossierPdf` produz os bytes do PDF.
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import type { Content, TableCell } from "pdfmake";
import type {
  DossierData,
  DossierLabGroup,
  DossierLabRow,
  DossierMeasurementGroup,
  DossierMetric,
} from "./data.js";
import { formatNumber, LABELS, type DossierLanguage, type Labels } from "./i18n.js";

type PdfMake = typeof import("pdfmake");
type TDocumentDefinitions = Parameters<PdfMake["createPdf"]>[0];
const require = createRequire(import.meta.url);

const COR_CABECALHO = "#E8ECEF";
const COR_LINHA = "#D5DAE0";
const TRACO = "–";

let pdfmake: PdfMake | undefined;

/** Carrega o pdfmake uma vez: fontes embutidas (do pacote), sem acesso a URLs nem a outros ficheiros. */
function motor(): PdfMake {
  if (pdfmake) return pdfmake;
  const pm = require("pdfmake") as PdfMake;
  const pasta = join(dirname(require.resolve("pdfmake/package.json")), "build", "fonts", "Roboto");
  const fontes = {
    normal: join(pasta, "Roboto-Regular.ttf"),
    bold: join(pasta, "Roboto-Medium.ttf"),
    italics: join(pasta, "Roboto-Italic.ttf"),
    bolditalics: join(pasta, "Roboto-MediumItalic.ttf"),
  };
  pm.setFonts({ Roboto: fontes });
  pm.setUrlAccessPolicy(() => false);
  const permitidos = new Set(Object.values(fontes).map((f) => resolve(f)));
  pm.setLocalAccessPolicy((p) => permitidos.has(resolve(p)));
  pdfmake = pm;
  return pm;
}

const num = (n: number | null, lang: DossierLanguage): string =>
  n === null ? TRACO : formatNumber(n, lang);

function tabela(
  cabecalho: string[],
  linhas: TableCell[][],
  larguras: Array<number | "*" | "auto">,
): Content {
  return {
    table: {
      headerRows: 1,
      dontBreakRows: true,
      widths: larguras,
      body: [cabecalho.map((t) => ({ text: t, style: "th" })), ...linhas],
    },
    layout: {
      fillColor: (i: number) => (i === 0 ? COR_CABECALHO : null),
      hLineColor: () => COR_LINHA,
      vLineColor: () => COR_LINHA,
      hLineWidth: () => 0.5,
      vLineWidth: () => 0.5,
      paddingTop: () => 2,
      paddingBottom: () => 2,
    },
    margin: [0, 2, 0, 8],
  };
}

const titulo = (t: string): Content => ({ text: t, style: "h1" });
const subtitulo = (t: string): Content => ({ text: t, style: "h2" });
const aviso = (t: string): Content => ({ text: t, style: "nota", margin: [0, 2, 0, 8] });

function referencia(l: DossierLabRow, lang: DossierLanguage): string {
  if (l.ref_text) return l.ref_text;
  if (l.ref_low !== null && l.ref_high !== null)
    return `${formatNumber(l.ref_low, lang)} ${TRACO} ${formatNumber(l.ref_high, lang)}`;
  if (l.ref_low !== null) return `≥ ${formatNumber(l.ref_low, lang)}`;
  if (l.ref_high !== null) return `≤ ${formatNumber(l.ref_high, lang)}`;
  return TRACO;
}

function estadoRef(s: DossierLabRow["ref_status"], t: Labels): string {
  return s === "low"
    ? t.refLow
    : s === "high"
      ? t.refHigh
      : s === "normal"
        ? t.refNormal
        : t.refUnknown;
}

function valorLab(l: DossierLabRow, lang: DossierLanguage): string {
  if (l.value === null) return l.value_text ?? TRACO;
  return `${l.comparator ?? ""}${formatNumber(l.value, lang)}`;
}

function capa(d: DossierData, t: Labels): Content[] {
  const c = d.cover;
  const linhas: Array<[string, string]> = [
    [t.patient, c.patient_name ?? t.patientUnknown],
    [t.age, c.age === null ? TRACO : `${c.age} ${t.years}`],
    [t.doctor, c.doctor?.name ?? TRACO],
    [t.specialty, c.specialty ?? TRACO],
  ];
  if (c.doctor?.clinic) linhas.push([t.clinic, c.doctor.clinic]);
  linhas.push([t.period, `${c.from} ${TRACO} ${c.to}`], [t.generatedOn, c.generated_on]);
  return [
    { text: t.title, style: "titulo" },
    { text: t.subtitle, style: "subtitulo" },
    {
      table: {
        widths: [110, "*"],
        body: linhas.map(([k, v]) => [{ text: k, bold: true }, v]),
      },
      layout: {
        hLineColor: () => COR_LINHA,
        vLineWidth: () => 0,
        hLineWidth: () => 0.5,
        paddingTop: () => 4,
        paddingBottom: () => 4,
      },
      margin: [0, 10, 0, 14],
    },
    aviso(t.dataOnly),
    aviso(t.originLegend),
  ];
}

function medicacao(d: NonNullable<DossierData["medication"]>, t: Labels, hoje: string): Content[] {
  const linhas = (xs: typeof d.current): TableCell[][] =>
    xs.map((m) => [
      m.name,
      m.dose ?? TRACO,
      m.schedule ?? TRACO,
      m.started_on ?? TRACO,
      m.stopped_on ?? TRACO,
      t.userRecord,
    ]);
  const cab = [t.colName, t.colDose, t.colSchedule, t.colStarted, t.colStopped, t.colOrigin];
  const larg: Array<number | "*"> = ["*", 70, 80, 55, 55, 110];
  return [
    titulo(t.sectionMedication),
    subtitulo(`${t.currentMedication} (${t.asOf} ${hoje})`),
    d.current.length > 0 ? tabela(cab, linhas(d.current), larg) : aviso(t.noData),
    subtitulo(t.medicationChanges),
    d.changes.length > 0 ? tabela(cab, linhas(d.changes), larg) : aviso(t.noData),
  ];
}

function suplementos(
  d: NonNullable<DossierData["supplements"]>,
  t: Labels,
  hoje: string,
): Content[] {
  const bloco = (k: string) => (t.blocks as Record<string, string>)[k] ?? k;
  const sim = (v: boolean | null) => (v === null ? TRACO : v ? t.yes : t.no);
  const atuais: TableCell[][] = d.current.map((s) => [
    s.name,
    s.dose,
    s.form ?? TRACO,
    sim(s.with_food),
    bloco(s.block),
    s.started_on,
    t.userRecord,
  ]);
  // Antes e Depois: o texto do campo que mudou (com comida: sim/não; bloco: o nome na língua).
  const lado = (campo: string | null, v: string | null): string => {
    if (v === null) return TRACO;
    if (campo === "with_food") return v === "yes" ? t.yes : t.no;
    if (campo === "block") return bloco(v);
    return v;
  };
  const mudancas: TableCell[][] = d.changes.map((c) => [
    c.effective_date,
    c.supplement,
    t.changeType[c.change_type],
    lado(c.field, c.before),
    lado(c.field, c.after),
    t.userRecord,
  ]);
  return [
    titulo(t.sectionSupplements),
    subtitulo(`${t.currentSupplements} (${t.asOf} ${hoje})`),
    atuais.length > 0
      ? tabela(
          [t.colName, t.colDose, t.colForm, t.colWithFood, t.colBlock, t.colStarted, t.colOrigin],
          atuais,
          ["*", 60, 50, 45, 55, 55, 90],
        )
      : aviso(t.noData),
    subtitulo(t.supplementChanges),
    mudancas.length > 0
      ? tabela(
          [t.colDate, t.colSupplement, t.colChange, t.colBefore, t.colAfter, t.colOrigin],
          mudancas,
          [55, "*", 60, 70, 70, 90],
        )
      : aviso(t.noData),
    ...(d.changes_truncated ? [aviso(t.truncatedRows)] : []),
  ];
}

function analises(d: DossierLabGroup[], t: Labels, lang: DossierLanguage): Content[] {
  const out: Content[] = [titulo(t.sectionLabs)];
  if (d.length === 0) return [...out, aviso(t.noData)];
  for (const g of d) {
    const cab = `${g.collected_on}${g.lab ? `  ${TRACO}  ${t.laboratory}: ${g.lab}` : ""}`;
    const linhas: TableCell[][] = g.rows.map((l) => [
      l.loinc ? `${l.marker} (LOINC ${l.loinc})` : l.marker,
      valorLab(l, lang),
      l.unit ?? TRACO,
      referencia(l, lang),
      estadoRef(l.ref_status, t),
      l.origin_document ? `${t.document}: ${l.origin_document}` : t.document,
    ]);
    out.push({
      stack: [
        subtitulo(cab),
        tabela(
          [t.colMarker, t.colValue, t.colUnit, t.colReference, t.colStatus, t.colOrigin],
          linhas,
          ["*", 45, 45, 70, 70, 95],
        ),
      ],
    });
  }
  return out;
}

function metricas(d: DossierMetric[], t: Labels, lang: DossierLanguage): Content[] {
  const out: Content[] = [titulo(t.sectionMetrics), aviso(t.metricsNote)];
  if (d.length === 0) return [...out, aviso(t.noData)];
  for (const m of d) {
    const cabecalho = `${m.name} (${m.unit})`;
    const marca = m.brand === "whoop" ? t.brandWhoop : m.brand === "oura" ? t.brandOura : null;
    const corpo =
      m.kind === "physical"
        ? tabela(
            [t.colMonth, `${t.brandWhoop}`, `${t.brandOura}`, t.colDays],
            m.months.map((x) => [
              x.month,
              num(x.whoop, lang),
              num(x.oura, lang),
              String(x.days_with_data),
            ]),
            [70, 90, 90, 90],
          )
        : tabela(
            [t.colMonth, `${marca ?? ""}`, t.colDays],
            m.months.map((x) => [x.month, num(x.value, lang), String(x.days_with_data)]),
            [70, 90, 90],
          );
    out.push({ stack: [subtitulo(cabecalho), corpo], unbreakable: true });
  }
  return out;
}

function valoresMedicao(
  g: DossierMeasurementGroup,
  v: Record<string, number>,
  lang: DossierLanguage,
  t: Labels,
): string {
  const n = (x: number | undefined) => (x === undefined ? TRACO : formatNumber(x, lang));
  switch (g.type) {
    case "blood_pressure": {
      const base = `${n(v["systolic_mmhg"])}/${n(v["diastolic_mmhg"])} mmHg`;
      return v["pulse_bpm"] !== undefined ? `${base}, ${t.pulse} ${n(v["pulse_bpm"])} bpm` : base;
    }
    case "weight":
      return `${n(v["kg"])} kg`;
    case "glucose":
      return `${n(v["mg_dl"])} mg/dL`;
    case "body_temperature":
      return `${n(v["celsius"])} °C`;
    case "heart_rate":
      return `${n(v["bpm"])} bpm`;
  }
}

function medicoes(d: DossierMeasurementGroup[], t: Labels, lang: DossierLanguage): Content[] {
  const out: Content[] = [titulo(t.sectionMeasurements)];
  if (d.length === 0) return [...out, aviso(t.noData)];
  for (const g of d) {
    out.push({
      stack: [
        subtitulo(t.measurementType[g.type]),
        tabela(
          [t.colDate, t.colTime, t.colValues, t.colOrigin],
          g.rows.map((r) => [
            r.measured_on,
            r.time,
            valoresMedicao(g, r.values, lang, t),
            t.originChannel[r.origin],
          ]),
          [60, 40, "*", 120],
        ),
        ...(g.truncated ? [aviso(t.truncatedRows)] : []),
      ],
    });
  }
  return out;
}

/** O documento pdfmake do dossiê: puro, sem rede nem ficheiros. */
export function buildDocDefinition(d: DossierData): TDocumentDefinitions {
  const lang = d.language;
  const t = LABELS[lang];
  const conteudo: Content[] = [...capa(d, t)];
  const secoes: Content[][] = [];
  if (d.medication) secoes.push(medicacao(d.medication, t, d.cover.generated_on));
  if (d.supplements) secoes.push(suplementos(d.supplements, t, d.cover.generated_on));
  if (d.labs) secoes.push(analises(d.labs, t, lang));
  if (d.metrics) secoes.push(metricas(d.metrics, t, lang));
  if (d.measurements) secoes.push(medicoes(d.measurements, t, lang));
  for (const s of secoes) {
    // Cada secção começa numa página nova, depois da capa.
    const [primeiro, ...resto] = s;
    conteudo.push({ ...(primeiro as object), pageBreak: "before" } as Content, ...resto);
  }

  return {
    pageSize: "A4",
    pageMargins: [40, 40, 40, 50],
    defaultStyle: { font: "Roboto", fontSize: 8.5, lineHeight: 1.15 },
    info: {
      title: t.title,
      author: "Health Hub",
      // Data do dossiê (e não a do relógio): o mesmo conteúdo dá o mesmo PDF.
      creationDate: new Date(`${d.cover.generated_on}T12:00:00Z`),
    },
    styles: {
      titulo: { fontSize: 24, bold: true, margin: [0, 120, 0, 4] },
      subtitulo: { fontSize: 12, color: "#4A5560" },
      h1: { fontSize: 15, bold: true, margin: [0, 0, 0, 6] },
      h2: { fontSize: 10.5, bold: true, margin: [0, 6, 0, 2] },
      th: { bold: true, fontSize: 8 },
      nota: { fontSize: 8.5, color: "#4A5560" },
    },
    content: conteudo,
    footer: (pagina: number, total: number): Content => ({
      columns: [
        { text: t.title, alignment: "left", fontSize: 7.5, color: "#6B7580" },
        {
          text: `${t.page} ${pagina} ${t.of} ${total}`,
          alignment: "right",
          fontSize: 7.5,
          color: "#6B7580",
        },
      ],
      margin: [40, 18, 40, 0],
    }),
  };
}

/** Gera os bytes do PDF. */
export async function renderDossierPdf(d: DossierData): Promise<Buffer> {
  return motor().createPdf(buildDocDefinition(d)).getBuffer();
}
