// Elbow flexion (biceps curl, with or without a light weight), side camera view, the arm on the
// side facing the camera.
//
// IMPORTANT: thresholds are an engineering starting point, NOT clinically validated values; a
// physiotherapist calibrates them per patient via exercises.analysis_config_json.
//
// Primary angle: elbow interior angle shoulder-elbow-wrist, DECREASING as the hand comes up.
// Faults: the elbow drifting forward away from the body (the shoulder doing the work),
// swinging the trunk to throw the weight, moving too fast, stopping short.

import { createRepEngine, ENGINE_ERRORS, ENGINE_PHASES, fmtDeg, pointAccessors } from "./repEngine.js";
import { angleBetween, angleFromVertical2d, jointAngle, sub } from "../pose/geometry.js";
import { LANDMARK as L } from "../pose/landmarks.js";

export const ANALYZER_KEY = "elbow_flexion";

export const DEFAULT_CONFIG = Object.freeze({
  view: "SIDE",
  restAngle: 145, // arm straighter than this = starting position
  targetAngle: 65, // hand up toward the shoulder
  maxAngle: null,
  holdMs: 500,
  maxAngularSpeedDegPerSec: 240,
  maxUpperArmDeg: 25, // upper arm angle from the trunk line
  maxTrunkSwingDeg: 10, // trunk tilt change from the resting posture
});

export const PHASE_LABELS = Object.freeze({ ...ENGINE_PHASES, MOVING: "Curling", RETURNING: "Lowering" });

const part = (side, name) => L[`${side}_${name}`];

export const ERROR_CATALOG = Object.freeze({
  ...ENGINE_ERRORS,
  NOT_AT_START: { ...ENGINE_ERRORS.NOT_AT_START, message: "Let your arm hang straight by your side to start." },
  RANGE_TOO_LOW: { ...ENGINE_ERRORS.RANGE_TOO_LOW, message: "Bend your elbow a little more, bringing your hand toward your shoulder." },
  ELBOW_DRIFT: { priority: 80, message: "Keep your elbow tucked in by your side." },
  TRUNK_SWING: { priority: 85, message: "Keep your body still. Don't swing to lift." },
});

export const INCOMPLETE_MESSAGES = Object.freeze({
  RANGE_TOO_LOW: "Bend your elbow a little further next time.",
  HOLD_TOO_SHORT: "Pause for a moment at the top before lowering.",
});

export const VOICE_PROMPTS = Object.freeze({
  intro: "Stand or sit side-on to the camera, with your arm hanging by your side.",
  ready: "Good. Now bend your elbow and bring your hand up toward your shoulder.",
  holdComplete: "And lower slowly.",
});

export const REFINED_MESSAGES = Object.freeze({
  ELBOW_DRIFT: "Only your forearm moves. Your upper arm stays against your side.",
  TRUNK_SWING: "Stand tall. If you have to swing, the weight may be too heavy.",
  MOVING_TOO_FAST: "Two seconds up, two seconds down.",
});

const SPEC = {
  analyzerKey: ANALYZER_KEY,
  defaultConfig: DEFAULT_CONFIG,
  errorCatalog: ERROR_CATALOG,
  incompleteMessages: INCOMPLETE_MESSAGES,
  sided: true,
  metricKey: "meanPeakElbowFlexionDeg",
  metricFromAngle: (interior) => 180 - interior,
  required: (side) => [part(side, "shoulder"), part(side, "elbow"), part(side, "wrist"), part(side, "hip")],
  measure(frame, side) {
    const { img, world } = pointAccessors(frame);
    // MediaPipe's 3D world landmarks tend to under-read elbow flexion near the top of a curl
    // (the forearm and hand occlude the upper arm and depth is noisy). With the camera side-on
    // the curl happens in the image plane, so the 2D angle is reliable there; use whichever
    // shows the bend more clearly, so a real curl is not marked short because of the camera.
    const flat = (q) => ({ x: q.x, y: q.y, z: 0 });
    const elbow3d = jointAngle(world(part(side, "shoulder")), world(part(side, "elbow")), world(part(side, "wrist")));
    const elbow2d = jointAngle(flat(img(part(side, "shoulder"))), flat(img(part(side, "elbow"))), flat(img(part(side, "wrist"))));
    const elbow = Math.min(elbow3d, elbow2d);
    return {
      primary: elbow,
      flexion: 180 - elbow,
      upperArm: angleBetween(sub(img(part(side, "elbow")), img(part(side, "shoulder"))), sub(img(part(side, "hip")), img(part(side, "shoulder")))),
      trunk: angleFromVertical2d(img(part(side, "hip")), img(part(side, "shoulder"))),
    };
  },
  checks({ v, base, cfg, side }) {
    const out = [];
    if (v.upperArm > cfg.maxUpperArmDeg) out.push({ code: "ELBOW_DRIFT", detail: { side, message: `Keep your ${side} elbow tucked in by your side.`, landmarks: [part(side, "elbow")] } });
    if (base && Math.abs(v.trunk - base.trunk) > cfg.maxTrunkSwingDeg) out.push({ code: "TRUNK_SWING", detail: { landmarks: [part(side, "shoulder"), part(side, "hip")] } });
    return out;
  },
  rangeDetail: (side) => ({ side, message: `Bend your ${side} elbow a little more.`, landmarks: [part(side, "elbow")] }),
  trackingMessage(tracking, side) {
    if (tracking.reason === "NO_PERSON") return "Stand side-on to the camera so I can see you.";
    return `Turn side-on so your ${side ? `${side} ` : ""}shoulder, elbow, hand and hip are visible.`;
  },
  display: (v) => [
    { label: "Elbow flexion", value: fmtDeg(v.flexion) },
    { label: "Upper arm", value: fmtDeg(v.upperArm) },
  ],
};

export function createEvaluator(overrides = {}, options = {}) {
  return createRepEngine(SPEC, overrides, options);
}

/** Scripted movement for the "simulated input" mode (synthetic, not patient data). */
export function simulationKeyframes() {
  const base = { view: "SIDE", cameraSide: "left", leftArmPlane: 90 };
  const down = (at, x = {}) => ({ at, ...base, leftArmElev: 4, leftElbow: 172, ...x });
  const up = (at, x = {}) => ({ at, ...base, leftArmElev: 6, leftElbow: 50, ...x });
  return [
    down(0), down(2500),
    up(4300), up(5000), down(6800), down(7400), // clean
    up(9200, { leftArmElev: 45 }), up(11800, { leftArmElev: 45 }), up(12300), up(13000), down(14800), down(15400), // elbow drifts forward
    up(17200, { trunkForward: -15 }), up(19500, { trunkForward: -15 }), down(21300), down(21900), // swings
    up(23700), up(24400), down(26200), down(26800), // clean
  ];
}
