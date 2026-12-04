// Maps an exercise's analyzerKey (exercises.analyzer_key in the database) to its on-device
// analyzer module. To add an exercise: create a module exporting ANALYZER_KEY,
// DEFAULT_CONFIG, ERROR_CATALOG and createEvaluator(config, {targetReps}) — see
// docs/EXERCISE_ANALYSIS.md — register it here, and set analyzer_key on the exercise row.

import * as elbowFlexion from "./elbowFlexion.js";
import * as hipAbductionStanding from "./hipAbductionStanding.js";
import * as kneeExtensionSeated from "./kneeExtensionSeated.js";
import * as miniSquat from "./miniSquat.js";
import * as referenceDtw from "./referenceDtw.js";
import * as shoulderAbduction from "./shoulderAbduction.js";
import * as shoulderFlexion from "./shoulderFlexion.js";

const ANALYZERS = {
  [shoulderAbduction.ANALYZER_KEY]: shoulderAbduction,
  // Rule-based analyzers built on the shared repetition engine (repEngine.js).
  [shoulderFlexion.ANALYZER_KEY]: shoulderFlexion,
  [elbowFlexion.ANALYZER_KEY]: elbowFlexion,
  [kneeExtensionSeated.ANALYZER_KEY]: kneeExtensionSeated,
  [miniSquat.ANALYZER_KEY]: miniSquat,
  [hipAbductionStanding.ANALYZER_KEY]: hipAbductionStanding,
  // Generic: compares the patient with a therapist reference recording (analysisConfig.reference).
  [referenceDtw.ANALYZER_KEY]: referenceDtw,
};

export function getAnalyzer(analyzerKey) {
  return analyzerKey ? ANALYZERS[analyzerKey] ?? null : null;
}

export function isSupported(analyzerKey) {
  return getAnalyzer(analyzerKey) !== null;
}

/**
 * @param {string} analyzerKey
 * @param {object|null} serverConfig analysisConfig from GET /api/exercises/{id}
 * @param {{targetReps:number}} options
 */
export function createEvaluatorFor(analyzerKey, serverConfig, options) {
  const analyzer = getAnalyzer(analyzerKey);
  if (!analyzer) throw new Error(`No on-device analyzer registered for "${analyzerKey}"`);
  return analyzer.createEvaluator(serverConfig || {}, options);
}

export const SUPPORTED_ANALYZERS = Object.keys(ANALYZERS);
