import type { DefinedTool } from "../registry.js";
import { addMeasurement } from "./add-measurement.js";
import { addNoteTool } from "./add-note.js";
import { addSupplementTool } from "./add-supplement.js";
import { getDailyInsightTool } from "./get-daily-insight.js";
import { getIntakesTool } from "./get-intakes.js";
import { getLabsTool } from "./get-labs.js";
import { getMeasurementsTool } from "./get-measurements.js";
import { getMetricsTool } from "./get-metrics.js";
import { getProfileTool } from "./get-profile.js";
import { getStatusTool } from "./get-status.js";
import { getSupplementChangesTool } from "./get-supplement-changes.js";
import { getSupplementsTool } from "./get-supplements.js";
import { logIntakeTool } from "./log-intake.js";
import { listMetrics } from "./list-metrics.js";
import { setBlockTimeTool } from "./set-block-time.js";
import { stopSupplementTool } from "./stop-supplement.js";
import { updateProfileTool } from "./update-profile.js";
import { updateSupplementTool } from "./update-supplement.js";

export const TOOLS: readonly DefinedTool[] = [
  listMetrics,
  getMetricsTool,
  getDailyInsightTool,
  getMeasurementsTool,
  getLabsTool,
  getSupplementsTool,
  getSupplementChangesTool,
  getIntakesTool,
  getProfileTool,
  getStatusTool,
  addMeasurement,
  addSupplementTool,
  updateSupplementTool,
  stopSupplementTool,
  setBlockTimeTool,
  logIntakeTool,
  addNoteTool,
  updateProfileTool,
];
