import type { DefinedTool } from "../registry.js";
import { addMeasurement } from "./add-measurement.js";
import { addNoteTool } from "./add-note.js";
import { addSupplementTool } from "./add-supplement.js";
import { buildDossierTool } from "./build-dossier.js";
import { confirmDocumentTool } from "./confirm-document.js";
import { getDossierDataTool } from "./get-dossier-data.js";
import { getDocumentLinkTool } from "./get-document-link.js";
import { getDocumentTool } from "./get-document.js";
import { getDailyInsightTool } from "./get-daily-insight.js";
import { getIntakesTool } from "./get-intakes.js";
import { getLabsTool } from "./get-labs.js";
import { getMeasurementsTool } from "./get-measurements.js";
import { getMetricsTool } from "./get-metrics.js";
import { getProfileTool } from "./get-profile.js";
import { getStatusTool } from "./get-status.js";
import { getSupplementChangesTool } from "./get-supplement-changes.js";
import { getSupplementsTool } from "./get-supplements.js";
import { getTodayTool } from "./get-today.js";
import { logIntakeTool } from "./log-intake.js";
import { listDocumentsTool } from "./list-documents.js";
import { listMetrics } from "./list-metrics.js";
import { rejectDocumentTool } from "./reject-document.js";
import { searchArchiveTool } from "./search-archive.js";
import { setMetricSourceTool } from "./set-metric-source.js";
import { setBlockTimeTool } from "./set-block-time.js";
import { setTodayMetricsTool } from "./set-today-metrics.js";
import { stopSupplementTool } from "./stop-supplement.js";
import { updateProfileTool } from "./update-profile.js";
import { updateSupplementTool } from "./update-supplement.js";
import { uploadDocumentTool } from "./upload-document.js";
import { upsertDoctorTool } from "./upsert-doctor.js";

export const TOOLS: readonly DefinedTool[] = [
  listMetrics,
  getMetricsTool,
  getDailyInsightTool,
  getTodayTool,
  getMeasurementsTool,
  getLabsTool,
  getSupplementsTool,
  getSupplementChangesTool,
  getIntakesTool,
  getProfileTool,
  getStatusTool,
  searchArchiveTool,
  listDocumentsTool,
  getDocumentTool,
  getDocumentLinkTool,
  getDossierDataTool,
  addMeasurement,
  addSupplementTool,
  updateSupplementTool,
  stopSupplementTool,
  setBlockTimeTool,
  setMetricSourceTool,
  setTodayMetricsTool,
  logIntakeTool,
  addNoteTool,
  updateProfileTool,
  upsertDoctorTool,
  buildDossierTool,
  uploadDocumentTool,
  confirmDocumentTool,
  rejectDocumentTool,
];
