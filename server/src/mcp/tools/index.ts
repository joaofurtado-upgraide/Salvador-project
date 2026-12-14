import type { DefinedTool } from "../registry.js";
import { addMeasurement } from "./add-measurement.js";
import { listMetrics } from "./list-metrics.js";

export const TOOLS: readonly DefinedTool[] = [listMetrics, addMeasurement];
