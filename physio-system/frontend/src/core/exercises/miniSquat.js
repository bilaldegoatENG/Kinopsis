// Mini squat, side camera view (the side facing the camera is analysed).
//
// IMPORTANT: thresholds are an engineering starting point, NOT clinically validated values; a
// physiotherapist calibrates them per patient via exercises.analysis_config_json.
//
// Primary angle: knee interior angle hip-knee-ankle, DECREASING as the patient squats
// (≈175° standing). A rep counts when the knee bends to targetAngle (≈60° of flexion), is held
// briefly and the patient stands back up. Faults: squatting too deep for a mini squat, the
// chest dropping forward, heels lifting, moving too fast, stopping short.

import { createRepEngine, ENGINE_ERRORS, ENGINE_PHASES, fmtDeg, pointAccessors } from "./repEngine.js";
import { angleFromVertical2d, jointAngle } from "../pose/geometry.js";
import { LANDMARK as L } from "../pose/landmarks.js";

export const ANALYZER_KEY = "mini_squat";

export const DEFAULT_CONFIG = Object.freeze({
  view: "SIDE",
  restAngle: 160, // knee straighter than this = standing
  targetAngle: 120, // ≈60° of knee flexion
  maxAngle: 85, // deeper than this is no longer a mini squat
  holdMs: 500,
  maxAngularSpeedDegPerSec: 150,
  maxTrunkLeanDeg: 45, // trunk angle from vertical; some forward lean is normal in a squat
  maxHeelRise: 0.12, // heel rise relative to shank length, compared with standing
});

export const PHASE_LABELS = Object.freeze({ ...ENGINE_PHASES, MOVING: "Bending", RETURNING: "Standing up" });

const part = (side, name) => L[`${side}_${name}`];

export const ERROR_CATALOG = Object.freeze({
  ...ENGINE_ERRORS,
  NOT_AT_START: { ...ENGINE_ERRORS.NOT_AT_START, message: "Stand up tall to start, feet hip-width apart." },
  RANGE_TOO_LOW: { ...ENGINE_ERRORS.RANGE_TOO_LOW, message: "Bend your knees a little more, as if sitting back into a chair." },
  TOO_FAR: { ...ENGINE_ERRORS.TOO_FAR, message: "Not so low. This is a small squat." },
  CHEST_FORWARD: { priority: 85, message: "Keep your chest up. Don't lean too far forward." },
  HEELS_LIFT: { priority: 75, message: "Keep your heels flat on the floor." },
});

export const INCOMPLETE_MESSAGES = Object.freeze({
  RANGE_TOO_LOW: "Bend your knees a little more next time.",
  HOLD_TOO_SHORT: "Pause for a moment at the bottom before standing up.",
});

export const VOICE_PROMPTS = Object.freeze({
  intro: "Stand side-on to the camera, feet hip-width apart. Hold on to a chair if you need to.",
  ready: "Good. Now bend your knees slowly, as if sitting back into a chair.",
  holdComplete: "And stand up tall.",
});

export const REFINED_MESSAGES = Object.freeze({
  CHEST_FORWARD: "Push your hips back and keep your chest lifted.",
  HEELS_LIFT: "Keep your weight through your heels.",
  TOO_FAR: "Only bend halfway. Stop well before sitting down.",
  MOVING_TOO_FAST: "Go down for two seconds, and up for two.",
});

const SPEC = {
  analyzerKey: ANALYZER_KEY,
  defaultConfig: DEFAULT_CONFIG,
  errorCatalog: ERROR_CATALOG,
  incompleteMessages: INCOMPLETE_MESSAGES,
  sided: true,
  metricKey: "meanPeakKneeFlexionDeg",
  metricFromAngle: (interior) => 180 - interior,
  required: (side) => [part(side, "shoulder"), part(side, "hip"), part(side, "knee"), part(side, "ankle")],
  measure(frame, side, cfg) {
    const { img, world, visible } = pointAccessors(frame);
    const knee = jointAngle(world(part(side, "hip")), world(part(side, "knee")), world(part(side, "ankle")));
    // Heel height above the toe, normalised by shank length (camera-distance independent).
    let heelRise = NaN;
    if (visible(part(side, "heel"), cfg.minVisibility) && visible(part(side, "foot_index"), cfg.minVisibility)) {
      const shank = Math.hypot(img(part(side, "knee")).x - img(part(side, "ankle")).x, img(part(side, "knee")).y - img(part(side, "ankle")).y);
      if (shank > 0) heelRise = (img(part(side, "foot_index")).y - img(part(side, "heel")).y) / shank;
    }
    return {
      primary: knee,
      flexion: 180 - knee,
      trunk: angleFromVertical2d(img(part(side, "hip")), img(part(side, "shoulder"))),
      heelRise,
    };
  },
  checks({ v, base, cfg, side }) {
    const out = [];
    if (v.trunk > cfg.maxTrunkLeanDeg) out.push({ code: "CHEST_FORWARD", detail: { landmarks: [part(side, "shoulder"), part(side, "hip")] } });
    if (base && Number.isFinite(v.heelRise) && Number.isFinite(base.heelRise) && v.heelRise - base.heelRise > cfg.maxHeelRise) {
      out.push({ code: "HEELS_LIFT", detail: { landmarks: [part(side, "heel")] } });
    }
    return out;
  },
  trackingMessage(tracking) {
    if (tracking.reason === "NO_PERSON") return "Stand side-on to the camera so I can see you.";
    return "Step back so your whole body, from shoulders to feet, is visible.";
  },
  display: (v) => [
    { label: "Knee flexion", value: fmtDeg(v.flexion) },
    { label: "Trunk lean", value: fmtDeg(v.trunk) },
  ],
};

export function createEvaluator(overrides = {}, options = {}) {
  return createRepEngine(SPEC, overrides, options);
}

/** Scripted movement for the "simulated input" mode (synthetic, not patient data). */
export function simulationKeyframes() {
  const base = { view: "SIDE", cameraSide: "right" };
  const stand = (at, x = {}) => ({ at, ...base, leftHipFlex: 0, rightHipFlex: 0, leftKnee: 176, rightKnee: 176, trunkForward: 0, heelLift: 0, ...x });
  // Knee 115°: hips flex ~55°, shins tilt forward, trunk leans ~30° to stay balanced.
  const low = (at, x = {}) => ({ at, ...base, leftHipFlex: 33, rightHipFlex: 33, leftKnee: 115, rightKnee: 115, trunkForward: 28, heelLift: 0, ...x });
  return [
    stand(0), stand(2500),
    low(4500), low(5300), stand(7300), stand(7900), // clean
    low(9900, { trunkForward: 55 }), low(12500, { trunkForward: 55 }), low(13000), low(13600), stand(15600), stand(16200), // chest drops, corrects
    low(18200, { leftHipFlex: 50, rightHipFlex: 50, leftKnee: 75, rightKnee: 75 }), low(20500, { leftHipFlex: 50, rightHipFlex: 50, leftKnee: 75, rightKnee: 75 }), stand(22500), stand(23100), // too deep
    low(25100), low(25900), stand(27900), stand(28500), // clean
  ];
}
