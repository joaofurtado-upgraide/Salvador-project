// Títulos, cabeçalhos e rótulos do dossiê (QR11: na língua do médico). Texto fixo, nunca da AI.
// Os nomes dos marcadores vêm do dicionário (markers/dictionary.ts, em português, com o código
// LOINC ao lado); os das métricas, daqui. Sem frases com valores nem avaliações: só rótulos de
// tabelas (G5). Cuidado com palavras fora da guarda da frase do dia (teste G5).

export const DOSSIER_LANGUAGES = ["pt", "en", "es", "fr"] as const;
export type DossierLanguage = (typeof DOSSIER_LANGUAGES)[number];

export interface Labels {
  title: string;
  subtitle: string;
  patient: string;
  patientUnknown: string;
  age: string;
  years: string;
  doctor: string;
  specialty: string;
  clinic: string;
  period: string;
  generatedOn: string;
  asOf: string;
  dataOnly: string;
  originLegend: string;
  page: string;
  of: string;
  noData: string;
  truncatedRows: string;

  sectionMedication: string;
  sectionSupplements: string;
  sectionLabs: string;
  sectionMetrics: string;
  sectionMeasurements: string;

  currentMedication: string;
  medicationChanges: string;
  currentSupplements: string;
  supplementChanges: string;

  colName: string;
  colDose: string;
  colSchedule: string;
  colStarted: string;
  colStopped: string;
  colOrigin: string;
  colBlock: string;
  colForm: string;
  colWithFood: string;
  colDate: string;
  colSupplement: string;
  colChange: string;
  colBefore: string;
  colAfter: string;
  colMarker: string;
  colValue: string;
  colUnit: string;
  colReference: string;
  colStatus: string;
  colMonth: string;
  colDays: string;
  colTime: string;
  colValues: string;

  yes: string;
  no: string;
  userRecord: string;
  document: string;
  laboratory: string;

  refLow: string;
  refNormal: string;
  refHigh: string;
  refUnknown: string;

  metricsNote: string;
  brandWhoop: string;
  brandOura: string;

  changeType: Record<
    "start" | "dose" | "time" | "form" | "food" | "reminder" | "stop" | "resume",
    string
  >;
  blocks: Record<"manha" | "almoco" | "jantar" | "noite", string>;
  measurementType: Record<
    "blood_pressure" | "weight" | "glucose" | "body_temperature" | "heart_rate",
    string
  >;
  pulse: string;
  originChannel: Record<"voz" | "atalho" | "setup", string>;
}

const PT: Labels = {
  title: "Dossiê de saúde",
  subtitle: "Dados em bruto, cada um com a origem",
  patient: "Nome",
  patientUnknown: "Não indicado",
  age: "Idade",
  years: "anos",
  doctor: "Médico",
  specialty: "Especialidade",
  clinic: "Clínica",
  period: "Período",
  generatedOn: "Gerado em",
  asOf: "em",
  dataOnly:
    "Este documento reúne apenas dados registados, em tabelas, com a origem de cada valor. Não contém interpretações.",
  originLegend:
    "Origem: de onde vem cada valor (documento e laboratório, marca do dispositivo ou registo do utilizador).",
  page: "Página",
  of: "de",
  noData: "Sem dados neste período.",
  truncatedRows: "Mostram-se só os registos mais recentes.",

  sectionMedication: "Medicação",
  sectionSupplements: "Suplementos",
  sectionLabs: "Análises",
  sectionMetrics: "Whoop e Oura: médias mensais",
  sectionMeasurements: "Medições",

  currentMedication: "Medicação atual",
  medicationChanges: "Mudanças no período",
  currentSupplements: "Suplementos atuais",
  supplementChanges: "Mudanças no período",

  colName: "Nome",
  colDose: "Dose",
  colSchedule: "Horário",
  colStarted: "Início",
  colStopped: "Fim",
  colOrigin: "Origem",
  colBlock: "Momento do dia",
  colForm: "Forma",
  colWithFood: "Com comida",
  colDate: "Data",
  colSupplement: "Suplemento",
  colChange: "Mudança",
  colBefore: "Antes",
  colAfter: "Depois",
  colMarker: "Marcador",
  colValue: "Valor",
  colUnit: "Unidade",
  colReference: "Referência do laboratório",
  colStatus: "Face à referência",
  colMonth: "Mês",
  colDays: "Dias com dados",
  colTime: "Hora",
  colValues: "Valores",

  yes: "Sim",
  no: "Não",
  userRecord: "Registo do utilizador no Health Hub",
  document: "Documento",
  laboratory: "Laboratório",

  refLow: "Abaixo da referência",
  refNormal: "Dentro da referência",
  refHigh: "Acima da referência",
  refUnknown: "Sem referência",

  metricsNote:
    "Médias mensais dos dias com dados, por métrica e por marca. Os scores de cada marca (Recovery, Readiness, Strain) são próprios dessa marca e não se comparam entre si.",
  brandWhoop: "Whoop",
  brandOura: "Oura",

  changeType: {
    start: "Início",
    dose: "Dose",
    time: "Horário",
    form: "Forma",
    food: "Com comida",
    reminder: "Lembrete (min)",
    stop: "Paragem",
    resume: "Retoma",
  },
  blocks: { manha: "Manhã", almoco: "Almoço", jantar: "Jantar", noite: "Noite" },
  measurementType: {
    blood_pressure: "Tensão arterial",
    weight: "Peso",
    glucose: "Glicemia",
    body_temperature: "Temperatura corporal",
    heart_rate: "Frequência cardíaca",
  },
  pulse: "pulso",
  originChannel: { voz: "Voz (conversa)", atalho: "Atalho do iPhone", setup: "Configuração" },
};

const EN: Labels = {
  title: "Health dossier",
  subtitle: "Raw data, each value with its origin",
  patient: "Name",
  patientUnknown: "Not provided",
  age: "Age",
  years: "years",
  doctor: "Doctor",
  specialty: "Specialty",
  clinic: "Clinic",
  period: "Period",
  generatedOn: "Generated on",
  asOf: "as of",
  dataOnly:
    "This document only gathers recorded data, in tables, with the origin of each value. It contains no interpretation.",
  originLegend:
    "Origin: where each value comes from (document and laboratory, device brand or the user's own record).",
  page: "Page",
  of: "of",
  noData: "No data in this period.",
  truncatedRows: "Only the most recent records are shown.",

  sectionMedication: "Medication",
  sectionSupplements: "Supplements",
  sectionLabs: "Lab results",
  sectionMetrics: "Whoop and Oura: monthly averages",
  sectionMeasurements: "Measurements",

  currentMedication: "Current medication",
  medicationChanges: "Changes in the period",
  currentSupplements: "Current supplements",
  supplementChanges: "Changes in the period",

  colName: "Name",
  colDose: "Dose",
  colSchedule: "Schedule",
  colStarted: "Start",
  colStopped: "End",
  colOrigin: "Origin",
  colBlock: "Time of day",
  colForm: "Form",
  colWithFood: "With food",
  colDate: "Date",
  colSupplement: "Supplement",
  colChange: "Change",
  colBefore: "Before",
  colAfter: "After",
  colMarker: "Marker",
  colValue: "Value",
  colUnit: "Unit",
  colReference: "Laboratory reference",
  colStatus: "Versus reference",
  colMonth: "Month",
  colDays: "Days with data",
  colTime: "Time",
  colValues: "Values",

  yes: "Yes",
  no: "No",
  userRecord: "User record in Health Hub",
  document: "Document",
  laboratory: "Laboratory",

  refLow: "Below reference",
  refNormal: "Within reference",
  refHigh: "Above reference",
  refUnknown: "No reference",

  metricsNote:
    "Monthly averages of the days with data, per metric and per brand. Each brand's scores (Recovery, Readiness, Strain) belong to that brand and are not comparable with each other.",
  brandWhoop: "Whoop",
  brandOura: "Oura",

  changeType: {
    start: "Start",
    dose: "Dose",
    time: "Schedule",
    form: "Form",
    food: "With food",
    reminder: "Reminder (min)",
    stop: "Stop",
    resume: "Resume",
  },
  blocks: { manha: "Morning", almoco: "Lunch", jantar: "Dinner", noite: "Night" },
  measurementType: {
    blood_pressure: "Blood pressure",
    weight: "Weight",
    glucose: "Blood glucose",
    body_temperature: "Body temperature",
    heart_rate: "Heart rate",
  },
  pulse: "pulse",
  originChannel: { voz: "Voice (chat)", atalho: "iPhone Shortcut", setup: "Setup" },
};

const ES: Labels = {
  title: "Dosier de salud",
  subtitle: "Datos en bruto, cada uno con su origen",
  patient: "Nombre",
  patientUnknown: "No indicado",
  age: "Edad",
  years: "años",
  doctor: "Médico",
  specialty: "Especialidad",
  clinic: "Clínica",
  period: "Período",
  generatedOn: "Generado el",
  asOf: "a",
  dataOnly:
    "Este documento reúne solo datos registrados, en tablas, con el origen de cada valor. No contiene interpretaciones.",
  originLegend:
    "Origen: de dónde viene cada valor (documento y laboratorio, marca del dispositivo o registro del usuario).",
  page: "Página",
  of: "de",
  noData: "Sin datos en este período.",
  truncatedRows: "Solo se muestran los registros más recientes.",

  sectionMedication: "Medicación",
  sectionSupplements: "Suplementos",
  sectionLabs: "Análisis",
  sectionMetrics: "Whoop y Oura: medias mensuales",
  sectionMeasurements: "Mediciones",

  currentMedication: "Medicación actual",
  medicationChanges: "Cambios en el período",
  currentSupplements: "Suplementos actuales",
  supplementChanges: "Cambios en el período",

  colName: "Nombre",
  colDose: "Dosis",
  colSchedule: "Horario",
  colStarted: "Inicio",
  colStopped: "Fin",
  colOrigin: "Origen",
  colBlock: "Momento del día",
  colForm: "Forma",
  colWithFood: "Con comida",
  colDate: "Fecha",
  colSupplement: "Suplemento",
  colChange: "Cambio",
  colBefore: "Antes",
  colAfter: "Después",
  colMarker: "Marcador",
  colValue: "Valor",
  colUnit: "Unidad",
  colReference: "Referencia del laboratorio",
  colStatus: "Frente a la referencia",
  colMonth: "Mes",
  colDays: "Días con datos",
  colTime: "Hora",
  colValues: "Valores",

  yes: "Sí",
  no: "No",
  userRecord: "Registro del usuario en Health Hub",
  document: "Documento",
  laboratory: "Laboratorio",

  refLow: "Por debajo de la referencia",
  refNormal: "Dentro de la referencia",
  refHigh: "Por encima de la referencia",
  refUnknown: "Sin referencia",

  metricsNote:
    "Medias mensuales de los días con datos, por métrica y por marca. Las puntuaciones de cada marca (Recovery, Readiness, Strain) son propias de esa marca y no son comparables entre sí.",
  brandWhoop: "Whoop",
  brandOura: "Oura",

  changeType: {
    start: "Inicio",
    dose: "Dosis",
    time: "Horario",
    form: "Forma",
    food: "Con comida",
    reminder: "Recordatorio (min)",
    stop: "Suspensión",
    resume: "Reanudación",
  },
  blocks: { manha: "Mañana", almoco: "Almuerzo", jantar: "Cena", noite: "Noche" },
  measurementType: {
    blood_pressure: "Tensión arterial",
    weight: "Peso",
    glucose: "Glucemia",
    body_temperature: "Temperatura corporal",
    heart_rate: "Frecuencia cardíaca",
  },
  pulse: "pulso",
  originChannel: { voz: "Voz (conversación)", atalho: "Atajo del iPhone", setup: "Configuración" },
};

const FR: Labels = {
  title: "Dossier de santé",
  subtitle: "Données brutes, chacune avec son origine",
  patient: "Nom",
  patientUnknown: "Non indiqué",
  age: "Âge",
  years: "ans",
  doctor: "Médecin",
  specialty: "Spécialité",
  clinic: "Clinique",
  period: "Période",
  generatedOn: "Généré le",
  asOf: "au",
  dataOnly:
    "Ce document rassemble uniquement des données enregistrées, en tableaux, avec l'origine de chaque valeur. Il ne contient aucune interprétation.",
  originLegend:
    "Origine : d'où vient chaque valeur (document et laboratoire, marque de l'appareil ou saisie de l'utilisateur).",
  page: "Page",
  of: "sur",
  noData: "Aucune donnée sur cette période.",
  truncatedRows: "Seuls les enregistrements les plus récents sont affichés.",

  sectionMedication: "Médication",
  sectionSupplements: "Compléments",
  sectionLabs: "Analyses",
  sectionMetrics: "Whoop et Oura : moyennes mensuelles",
  sectionMeasurements: "Mesures",

  currentMedication: "Médication actuelle",
  medicationChanges: "Changements sur la période",
  currentSupplements: "Compléments actuels",
  supplementChanges: "Changements sur la période",

  colName: "Nom",
  colDose: "Dose",
  colSchedule: "Horaire",
  colStarted: "Début",
  colStopped: "Fin",
  colOrigin: "Origine",
  colBlock: "Moment de la journée",
  colForm: "Forme",
  colWithFood: "Avec repas",
  colDate: "Date",
  colSupplement: "Complément",
  colChange: "Changement",
  colBefore: "Avant",
  colAfter: "Après",
  colMarker: "Marqueur",
  colValue: "Valeur",
  colUnit: "Unité",
  colReference: "Référence du laboratoire",
  colStatus: "Par rapport à la référence",
  colMonth: "Mois",
  colDays: "Jours avec données",
  colTime: "Heure",
  colValues: "Valeurs",

  yes: "Oui",
  no: "Non",
  userRecord: "Saisie de l'utilisateur dans Health Hub",
  document: "Document",
  laboratory: "Laboratoire",

  refLow: "Sous la référence",
  refNormal: "Dans la référence",
  refHigh: "Au-dessus de la référence",
  refUnknown: "Sans référence",

  metricsNote:
    "Moyennes mensuelles des jours avec données, par métrique et par marque. Les scores de chaque marque (Recovery, Readiness, Strain) sont propres à cette marque et ne se comparent pas entre eux.",
  brandWhoop: "Whoop",
  brandOura: "Oura",

  changeType: {
    start: "Début",
    dose: "Dose",
    time: "Horaire",
    form: "Forme",
    food: "Avec repas",
    reminder: "Rappel (min)",
    stop: "Arrêt",
    resume: "Reprise",
  },
  blocks: { manha: "Matin", almoco: "Déjeuner", jantar: "Dîner", noite: "Nuit" },
  measurementType: {
    blood_pressure: "Tension artérielle",
    weight: "Poids",
    glucose: "Glycémie",
    body_temperature: "Température corporelle",
    heart_rate: "Fréquence cardiaque",
  },
  pulse: "pouls",
  originChannel: { voz: "Voix (conversation)", atalho: "Raccourci iPhone", setup: "Configuration" },
};

export const LABELS: Readonly<Record<DossierLanguage, Labels>> = { pt: PT, en: EN, es: ES, fr: FR };

type NomesMetrica = Record<Exclude<DossierLanguage, "pt">, string>;

/** Nomes das métricas fora do português (o português vem do catálogo, `name_pt`). */
const METRICAS: Record<string, NomesMetrica> = {
  hrv: {
    en: "Heart rate variability (HRV)",
    es: "Variabilidad de la frecuencia cardíaca (HRV)",
    fr: "Variabilité de la fréquence cardiaque (HRV)",
  },
  fc_repouso: {
    en: "Resting heart rate",
    es: "Frecuencia cardíaca en reposo",
    fr: "Fréquence cardiaque au repos",
  },
  sono_duracao: { en: "Sleep duration", es: "Duración del sueño", fr: "Durée du sommeil" },
  sono_tempo_na_cama: { en: "Time in bed", es: "Tiempo en la cama", fr: "Temps au lit" },
  sono_profundo: { en: "Deep sleep", es: "Sueño profundo", fr: "Sommeil profond" },
  sono_rem: { en: "REM sleep", es: "Sueño REM", fr: "Sommeil paradoxal (REM)" },
  sono_leve: { en: "Light sleep", es: "Sueño ligero", fr: "Sommeil léger" },
  sono_eficiencia: {
    en: "Sleep efficiency",
    es: "Eficiencia del sueño",
    fr: "Efficacité du sommeil",
  },
  freq_respiratoria: {
    en: "Respiratory rate",
    es: "Frecuencia respiratoria",
    fr: "Fréquence respiratoire",
  },
  spo2: {
    en: "Oxygen saturation (SpO2)",
    es: "Saturación de oxígeno (SpO2)",
    fr: "Saturation en oxygène (SpO2)",
  },
  temperatura_desvio: {
    en: "Temperature deviation",
    es: "Desviación de la temperatura",
    fr: "Écart de température",
  },
  temperatura_pele_whoop: {
    en: "Skin temperature (Whoop)",
    es: "Temperatura de la piel (Whoop)",
    fr: "Température de la peau (Whoop)",
  },
  passos: { en: "Steps", es: "Pasos", fr: "Pas" },
  energia_total: { en: "Total energy", es: "Energía total", fr: "Énergie totale" },
  whoop_recovery: { en: "Recovery (Whoop)", es: "Recovery (Whoop)", fr: "Recovery (Whoop)" },
  whoop_strain: { en: "Strain (Whoop)", es: "Strain (Whoop)", fr: "Strain (Whoop)" },
  whoop_sleep_performance: {
    en: "Sleep performance (Whoop)",
    es: "Rendimiento del sueño (Whoop)",
    fr: "Performance du sommeil (Whoop)",
  },
  oura_readiness: { en: "Readiness (Oura)", es: "Readiness (Oura)", fr: "Readiness (Oura)" },
  oura_sleep_score: {
    en: "Sleep score (Oura)",
    es: "Puntuación del sueño (Oura)",
    fr: "Score de sommeil (Oura)",
  },
  oura_activity_score: {
    en: "Activity score (Oura)",
    es: "Puntuación de actividad (Oura)",
    fr: "Score d'activité (Oura)",
  },
};

/** Chaves das métricas com tradução (o teste exige todas as do catálogo). */
export const TRANSLATED_METRICS: readonly string[] = Object.keys(METRICAS);

/** Nome da métrica na língua do dossiê (sem tradução, fica o do catálogo, em português). */
export function metricName(key: string, namePt: string, lang: DossierLanguage): string {
  if (lang === "pt") return namePt;
  return METRICAS[key]?.[lang] ?? namePt;
}

const UNIDADES: Record<string, NomesMetrica> = {
  "respirações/min": {
    en: "breaths/min",
    es: "respiraciones/min",
    fr: "respirations/min",
  },
  "°C face ao normal": {
    en: "°C versus baseline",
    es: "°C respecto a lo normal",
    fr: "°C par rapport à la normale",
  },
  passos: { en: "steps", es: "pasos", fr: "pas" },
  min: { en: "min", es: "min", fr: "min" },
};

/** Unidade da métrica na língua do dossiê. */
export function metricUnit(unit: string, lang: DossierLanguage): string {
  if (lang === "pt") return unit;
  return UNIDADES[unit]?.[lang] ?? unit;
}

const LOCALES: Record<DossierLanguage, string> = {
  pt: "pt-PT",
  en: "en-GB",
  es: "es-ES",
  fr: "fr-FR",
};

/** Número com o separador decimal da língua, sem separador de milhares (a fonte não tem o espaço fino do francês). */
export function formatNumber(n: number, lang: DossierLanguage, maxDecimals = 2): string {
  return new Intl.NumberFormat(LOCALES[lang], {
    maximumFractionDigits: maxDecimals,
    useGrouping: false,
  }).format(n);
}
