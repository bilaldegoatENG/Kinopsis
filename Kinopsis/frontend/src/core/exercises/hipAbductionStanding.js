// Standing hip abduction, front camera view. Either leg may be worked; the leg that moves out
// is analysed (named in the feedback).
//
// IMPORTANT: thresholds are an engineering starting point, NOT clinically validated values; a
// physiotherapist calibrates them per patient via exercises.analysis_config_json.
//
// Primary angle: thigh (hip->knee) relative to the pelvis, i.e. to the line perpendicular to the
// hip-to-hip line, so leaning the trunk does not inflate the reading. Faults: leaning the trunk
// sideways (the classic compensation), bending the working knee, swinging the leg forward
// instead of out to the side (detected from thigh foreshortening, as for ARM_FORWARD in the
// shoulder raise), going too high, moving too fast.

import { createRepEngine, ENGINE_ERRORS, ENGINE_PHASES, fmtDeg, pointAccessors } from "./repEngine.js";
import { angleBetween, angleFromVertical2d, jointAngle, mid, sub } from "../pose/geometry.js";
import { LANDMARK as L } from "../pose/landmarks.js";

export const ANALYZER_KEY = "hip_abduction_standing";

export const DEFAULT_CONFIG = Object.freeze({
  view: "FRONT",
  restAngle: 10,
  targetAngle: 25,
  maxAngle: 45,
  holdMs: 1000,
  holdToleranceDeg: 4,
  returnDropDeg: 8,
  maxAngularSpeedDegPerSec: 150,
  maxTrunkLeanDeg: 10,
  minKneeAngle: 155,
  minLegPlaneRatio: 0.8, // projected thigh length vs. standing; below = leg swinging forward
});

export const PHASE_LABELS = Object.freeze({ ...ENGINE_PHASES, MOVING: "Lifting", RETURNING: "Lowering" });

const REQUIRED = [L.left_shoulder, L.right_shoulder, L.left_hip, L.right_hip, L.left_knee, L.right_knee, L.left_ankle, L.right_ankle];

export const ERROR_CATALOG = Object.freeze({
  ...ENGINE_ERRORS,
  NOT_AT_START: { ...ENGINE_ERRORS.NOT_AT_START, message: "Stand tall with your feet together to start." },
  RANGE_TOO_LOW: { ...ENGINE_ERRORS.RANGE_TOO_LOW, message: "Lift your leg a little further out to the side." },
  TOO_FAR: { ...ENGINE_ERRORS.TOO_FAR, message: "Not so high. A small lift is enough." },
  TRUNK_LEAN: { priority: 85, message: "Keep your upper body upright. Don't lean to the side.", landmarks: [L.left_shoulder, L.right_shoulder, L.left_hip, L.right_hip] },
  KNEE_BENT: { priority: 75, message: "Keep your knee straight." },
  LEG_FORWARD: { priority: 80, message: "Move your leg out to the side, not forward." },
});

export const INCOMPLETE_MESSAGES = Object.freeze({
  RANGE_TOO_LOW: "Lift your leg a little further out to the side next time.",
  HOLD_TOO_SHORT: "Hold your leg out for a moment before lowering it.",
});

export const VOICE_PROMPTS = Object.freeze({
  intro: "Stand facing the camera, holding a chair for balance if you need to.",
  ready: "Good. Now lift one leg out to the side, keeping it straight.",
  holdComplete: "And lower slowly.",
});

export const REFINED_MESSAGES = Object.freeze({
  TRUNK_LEAN: "Keep your shoulders level, as if your back is against a wall.",
  LEG_FORWARD: "Keep your toes pointing forward and slide the leg straight out to the side.",
  KNEE_BENT: "Keep the whole leg straight, from hip to ankle.",
  MOVING_TOO_FAST: "Take about two seconds to lift, and two to lower.",
});

function legAngle(img, side) {
  const hipL = img(L.left_hip);
  const hipR = img(L.right_hip);
  // Pelvis "down": perpendicular to the hip line, pointing toward the feet.
  let down = { x: -(hipL.y - hipR.y), y: hipL.x - hipR.x, z: 0 };
  if (down.y < 0) down = { x: -down.x, y: -down.y, z: 0 };
  const hip = side === "left" ? hipL : hipR;
  return angleBetween(sub(img(L[`${side}_knee`]), hip), down);
}

const SPEC = {
  analyzerKey: ANALYZER_KEY,
  defaultConfig: DEFAULT_CONFIG,
  errorCatalog: ERROR_CATALOG,
  incompleteMessages: INCOMPLETE_MESSAGES,
  sided: false,
  metricKey: "meanPeakHipAbductionDeg",
  required: () => REQUIRED,
  measure(frame) {
    const { img, world } = pointAccessors(frame);
    const left = legAngle(img, "left");
    const right = legAngle(img, "right");
    const working = left >= right ? "left" : "right";
    const shoulderMid = mid(img(L.left_shoulder), img(L.right_shoulder));
    const hipMid = mid(img(L.left_hip), img(L.right_hip));
    const torso = Math.hypot(shoulderMid.x - hipMid.x, shoulderMid.y - hipMid.y);
    const thigh = (s) => Math.hypot(img(L[`${s}_knee`]).x - img(L[`${s}_hip`]).x, img(L[`${s}_knee`]).y - img(L[`${s}_hip`]).y) / (torso || NaN);
    return {
      primary: Math.max(left, right),
      left,
      right,
      working,
      trunk: angleFromVertical2d(hipMid, shoulderMid),
      kneeL: jointAngle(world(L.left_hip), world(L.left_knee), world(L.left_ankle)),
      kneeR: jointAngle(world(L.right_hip), world(L.right_knee), world(L.right_ankle)),
      thighL: thigh("left"),
      thighR: thigh("right"),
    };
  },
  checks({ v, base, cfg }) {
    const out = [];
    const s = v.working;
    const knee = s === "left" ? v.kneeL : v.kneeR;
    if (v.trunk > cfg.maxTrunkLeanDeg) out.push({ code: "TRUNK_LEAN" });
    if (knee < cfg.minKneeAngle) {
      out.push({ code: "KNEE_BENT", detail: { side: s, message: `Keep your ${s} knee straight.`, landmarks: [L[`${s}_knee`]] } });
    }
    const thigh = s === "left" ? v.thighL : v.thighR;
    const baseThigh = s === "left" ? base?.thighL : base?.thighR;
    if (baseThigh > 0 && v.primary > cfg.restAngle + 5 && thigh / baseThigh < cfg.minLegPlaneRatio) {
      out.push({ code: "LEG_FORWARD", detail: { side: s, message: `Move your ${s} leg out to the side, not forward.`, landmarks: [L[`${s}_knee`]] } });
    }
    return out;
  },
  trackingMessage(tracking) {
    if (tracking.reason === "NO_PERSON") return "Stand in front of the camera so I can see you.";
    return "Step back so your whole body, from shoulders to feet, is visible.";
  },
  display: (v) => [
    { label: "Left hip", value: fmtDeg(v.left) },
    { label: "Right hip", value: fmtDeg(v.right) },
    { label: "Trunk lean", value: fmtDeg(v.trunk) },
  ],
};

export function createEvaluator(overrides = {}, options = {}) {
  return createRepEngine(SPEC, overrides, options);
}

/** Scripted movement for the "simulated input" mode (synthetic, not patient data). */
export function simulationKeyframes() {
  const rest = (at, x = {}) => ({ at, view: "FRONT", leftHipAbd: 2, rightHipAbd: 2, trunkLateral: 0, rightKnee: 178, ...x });
  const out = (at, x = {}) => rest(at, { rightHipAbd: 32, ...x });
  return [
    rest(0), rest(2500),
    out(4300), out(5800), rest(7600), rest(8200), // clean
    out(10000, { trunkLateral: -16 }), out(13000, { trunkLateral: -16 }), out(13400), out(14800), rest(16600), rest(17200), // leans, corrects
    out(19000, { rightKnee: 130 }), out(21500, { rightKnee: 130 }), rest(23300), rest(23900), // bent knee
    out(25700), out(27200), rest(29000), rest(29600), // clean
  ];
}
