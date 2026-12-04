// Seated knee extension ("long arc quad"), side camera view, one leg (the side facing the camera).
//
// IMPORTANT: thresholds are an engineering starting point, NOT clinically validated values; a
// physiotherapist calibrates them per patient via exercises.analysis_config_json.
//
// Primary angle: knee interior angle hip-knee-ankle (90° = foot under the knee, 180° = straight).
// A rep counts when the knee reaches targetAngle, is held for holdMs and lowered back below
// restAngle. Faults: leaning the trunk back and lifting the thigh off the chair (both are the
// usual ways of "cheating" the last degrees of extension), moving too fast, stalling short.

import { createRepEngine, ENGINE_ERRORS, ENGINE_PHASES, fmtDeg, pointAccessors } from "./repEngine.js";
import { angleFromVertical2d, jointAngle } from "../pose/geometry.js";
import { LANDMARK as L } from "../pose/landmarks.js";

export const ANALYZER_KEY = "knee_extension_seated";

export const DEFAULT_CONFIG = Object.freeze({
  view: "SIDE",
  restAngle: 115, // knee bent at or below this = starting position (seated ≈ 90°)
  targetAngle: 160, // "straight enough" for a counted repetition
  maxAngle: null, // full extension is the goal: no upper limit
  holdMs: 2000,
  maxAngularSpeedDegPerSec: 180,
  maxTrunkShiftDeg: 15, // trunk tilting away from its resting angle
  maxThighLiftDeg: 12, // hip angle closing = thigh lifting off the chair
});

export const PHASE_LABELS = ENGINE_PHASES;

const part = (side, name) => L[`${side}_${name}`];

export const ERROR_CATALOG = Object.freeze({
  ...ENGINE_ERRORS,
  NOT_AT_START: { ...ENGINE_ERRORS.NOT_AT_START, message: "Sit with your foot back under your knee to start." },
  RANGE_TOO_LOW: { ...ENGINE_ERRORS.RANGE_TOO_LOW, message: "Straighten your knee a little more." },
  TRUNK_SHIFT: { priority: 85, message: "Sit tall and keep your back still. Don't lean back." },
  THIGH_LIFT: { priority: 75, message: "Keep your thigh resting on the chair." },
});

export const INCOMPLETE_MESSAGES = Object.freeze({
  RANGE_TOO_LOW: "Straighten your knee a little more next time.",
  HOLD_TOO_SHORT: "Hold your knee straight for a couple of seconds before lowering.",
});

export const VOICE_PROMPTS = Object.freeze({
  intro: "Sit on a firm chair, side-on to the camera, with your foot flat on the floor.",
  ready: "Good. Now slowly straighten your knee.",
  holdComplete: "And lower slowly.",
});

export const REFINED_MESSAGES = Object.freeze({
  TRUNK_SHIFT: "Keep your back against the chair while your knee straightens.",
  THIGH_LIFT: "Only the lower leg moves. Your thigh stays on the chair.",
  RANGE_TOO_LOW: "Tighten the muscle on the front of your thigh to straighten the knee.",
  MOVING_TOO_FAST: "Take about two seconds to straighten, and two to lower.",
});

const SPEC = {
  analyzerKey: ANALYZER_KEY,
  defaultConfig: DEFAULT_CONFIG,
  errorCatalog: ERROR_CATALOG,
  incompleteMessages: INCOMPLETE_MESSAGES,
  sided: true,
  metricKey: "meanPeakKneeExtensionDeg",
  required: (side) => [part(side, "shoulder"), part(side, "hip"), part(side, "knee"), part(side, "ankle")],
  measure(frame, side) {
    const { img, world } = pointAccessors(frame);
    return {
      primary: jointAngle(world(part(side, "hip")), world(part(side, "knee")), world(part(side, "ankle"))),
      hip: jointAngle(world(part(side, "shoulder")), world(part(side, "hip")), world(part(side, "knee"))),
      trunk: angleFromVertical2d(img(part(side, "hip")), img(part(side, "shoulder"))),
    };
  },
  checks({ v, base, cfg, side }) {
    const out = [];
    if (!base) return out;
    if (Math.abs(v.trunk - base.trunk) > cfg.maxTrunkShiftDeg) out.push({ code: "TRUNK_SHIFT", detail: { landmarks: [part(side, "shoulder"), part(side, "hip")] } });
    if (base.hip - v.hip > cfg.maxThighLiftDeg) out.push({ code: "THIGH_LIFT", detail: { landmarks: [part(side, "hip"), part(side, "knee")] } });
    return out;
  },
  rangeDetail: (side) => ({ side, message: `Straighten your ${side} knee a little more.`, landmarks: [part(side, "knee")] }),
  trackingMessage(tracking, side) {
    if (tracking.reason === "NO_PERSON") return "Sit side-on to the camera so I can see you.";
    return `Make sure your ${side ?? ""} hip, knee and ankle are visible, side-on to the camera.`.replace("  ", " ");
  },
  display: (v) => [
    { label: "Knee", value: fmtDeg(v.primary) },
    { label: "Hip", value: fmtDeg(v.hip) },
    { label: "Trunk", value: fmtDeg(v.trunk) },
  ],
};

export function createEvaluator(overrides = {}, options = {}) {
  return createRepEngine(SPEC, overrides, options);
}

/** Scripted movement for the "simulated input" mode (synthetic, not patient data). */
export function simulationKeyframes() {
  const seat = { view: "SIDE", cameraSide: "left", grounded: false, leftHipFlex: 90, rightHipFlex: 90, rightKnee: 90 };
  const down = (at, x = {}) => ({ at, ...seat, leftKnee: 90, ...x });
  const up = (at, x = {}) => ({ at, ...seat, leftKnee: 172, ...x });
  return [
    down(0), down(2500),
    up(4500), up(7000), down(9000), down(9600), // clean
    up(11600, { trunkForward: -20 }), up(14500, { trunkForward: -20 }), up(15000), up(17000), down(19000), down(19600), // leans back, corrects
    { at: 21500, ...seat, leftKnee: 135 }, { at: 24500, ...seat, leftKnee: 136 }, down(26000), down(26600), // stalls short
    up(28600), up(31000), down(33000), down(33600), // clean
  ];
}
