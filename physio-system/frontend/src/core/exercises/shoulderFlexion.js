// Forward shoulder raise (shoulder flexion), side camera view, the arm on the side facing the
// camera. Complements the frontal-plane Shoulder Raise (shoulder_abduction_bilateral).
//
// IMPORTANT: thresholds are an engineering starting point, NOT clinically validated values; a
// physiotherapist calibrates them per patient via exercises.analysis_config_json (e.g. raise
// targetAngle toward 150° as range improves).
//
// Primary angle: upper arm (shoulder->elbow) relative to the trunk line (shoulder->hip).
// Faults: bent elbow, leaning the trunk back to fake height, raising the arm out to the side
// instead of in front (the arm foreshortens in a side view), going too high, moving too fast.

import { createRepEngine, ENGINE_ERRORS, ENGINE_PHASES, fmtDeg, pointAccessors } from "./repEngine.js";
import { angleBetween, angleFromVertical2d, jointAngle, sub } from "../pose/geometry.js";
import { LANDMARK as L } from "../pose/landmarks.js";

export const ANALYZER_KEY = "shoulder_flexion";

export const DEFAULT_CONFIG = Object.freeze({
  view: "SIDE",
  restAngle: 30,
  targetAngle: 90, // shoulder height
  maxAngle: 125,
  holdMs: 1000,
  maxAngularSpeedDegPerSec: 200,
  minElbowAngle: 150,
  maxTrunkShiftDeg: 10,
  minArmPlaneRatio: 0.75,
  armPlaneCheckAboveDeg: 50,
});

export const PHASE_LABELS = Object.freeze({ ...ENGINE_PHASES, MOVING: "Raising", RETURNING: "Lowering" });

const part = (side, name) => L[`${side}_${name}`];
const flat = (q) => ({ x: q.x, y: q.y, z: 0 });

export const ERROR_CATALOG = Object.freeze({
  ...ENGINE_ERRORS,
  NOT_AT_START: { ...ENGINE_ERRORS.NOT_AT_START, message: "Let your arm rest by your side to start." },
  RANGE_TOO_LOW: { ...ENGINE_ERRORS.RANGE_TOO_LOW, message: "Raise your arm a little higher in front of you." },
  TOO_FAR: { ...ENGINE_ERRORS.TOO_FAR, message: "Not so high. Stop at the target height." },
  ELBOW_BENT: { priority: 75, message: "Keep your elbow straight." },
  TRUNK_SHIFT: { priority: 85, message: "Keep your back still. Don't lean back to lift higher." },
  ARM_TO_SIDE: { priority: 80, message: "Raise your arm straight in front of you, not out to the side." },
});

export const INCOMPLETE_MESSAGES = Object.freeze({
  RANGE_TOO_LOW: "Raise your arm a little higher next time.",
  HOLD_TOO_SHORT: "Hold your arm up for a moment before lowering.",
});

export const VOICE_PROMPTS = Object.freeze({
  intro: "Stand side-on to the camera, with your arm relaxed by your side and your thumb pointing forward.",
  ready: "Good. Now raise your straight arm in front of you.",
  holdComplete: "And lower slowly.",
});

export const REFINED_MESSAGES = Object.freeze({
  ELBOW_BENT: "Make a straight line from your shoulder to your hand.",
  TRUNK_SHIFT: "Tighten your stomach muscles and keep your ribs down.",
  ARM_TO_SIDE: "Point your arm straight ahead, toward the wall in front of you.",
  MOVING_TOO_FAST: "Take about two seconds to raise, and two to lower.",
});

const SPEC = {
  analyzerKey: ANALYZER_KEY,
  defaultConfig: DEFAULT_CONFIG,
  errorCatalog: ERROR_CATALOG,
  incompleteMessages: INCOMPLETE_MESSAGES,
  sided: true,
  metricKey: "meanPeakShoulderFlexionDeg",
  required: (side) => [part(side, "shoulder"), part(side, "elbow"), part(side, "wrist"), part(side, "hip")],
  measure(frame, side) {
    const { img, world } = pointAccessors(frame);
    const sh = img(part(side, "shoulder"));
    const hip = img(part(side, "hip"));
    const el = img(part(side, "elbow"));
    const torso = Math.hypot(sh.x - hip.x, sh.y - hip.y);
    return {
      primary: angleBetween(sub(el, sh), sub(hip, sh)),
      // 3D world landmarks often read a straight arm as bent (depth noise at the wrist); with the
      // camera side-on the arm moves in the image plane, so take the straighter of the 3D and
      // 2D readings to avoid flagging "keep your elbow straight" on a straight arm.
      elbow: Math.max(
        jointAngle(world(part(side, "shoulder")), world(part(side, "elbow")), world(part(side, "wrist"))),
        jointAngle(flat(sh), flat(el), flat(img(part(side, "wrist")))),
      ),
      trunk: angleFromVertical2d(hip, sh),
      armLen: torso > 0 ? Math.hypot(el.x - sh.x, el.y - sh.y) / torso : NaN,
    };
  },
  checks({ v, base, cfg, side }) {
    const out = [];
    if (v.primary > 45 && v.elbow < cfg.minElbowAngle) out.push({ code: "ELBOW_BENT", detail: { side, message: `Keep your ${side} elbow straight.`, landmarks: [part(side, "elbow")] } });
    if (base && Math.abs(v.trunk - base.trunk) > cfg.maxTrunkShiftDeg) out.push({ code: "TRUNK_SHIFT", detail: { landmarks: [part(side, "shoulder"), part(side, "hip")] } });
    if (base?.armLen > 0 && v.primary > cfg.armPlaneCheckAboveDeg && v.armLen / base.armLen < cfg.minArmPlaneRatio) {
      out.push({ code: "ARM_TO_SIDE", detail: { side, landmarks: [part(side, "elbow")] } });
    }
    return out;
  },
  tooFarDetail: (side) => ({ side, landmarks: [part(side, "elbow"), part(side, "wrist")] }),
  trackingMessage(tracking) {
    if (tracking.reason === "NO_PERSON") return "Stand side-on to the camera so I can see you.";
    return "Turn side-on and step back so your shoulder, arm, hand and hip are visible.";
  },
  display: (v) => [
    { label: "Arm raise", value: fmtDeg(v.primary) },
    { label: "Elbow", value: fmtDeg(v.elbow) },
    { label: "Trunk", value: fmtDeg(v.trunk) },
  ],
};

export function createEvaluator(overrides = {}, options = {}) {
  return createRepEngine(SPEC, overrides, options);
}

/** Scripted movement for the "simulated input" mode (synthetic, not patient data). */
export function simulationKeyframes() {
  const base = { view: "SIDE", cameraSide: "right", rightArmPlane: 90 };
  const down = (at, x = {}) => ({ at, ...base, rightArmElev: 5, rightElbow: 176, ...x });
  const up = (at, x = {}) => ({ at, ...base, rightArmElev: 98, rightElbow: 176, ...x });
  return [
    down(0), down(2500),
    up(4300), up(5800), down(7600), down(8200), // clean
    up(10000, { rightElbow: 120 }), up(13000, { rightElbow: 120 }), up(13400), up(14800), down(16600), down(17200), // bent elbow, corrects
    up(19000, { rightArmPlane: 25 }), up(21500, { rightArmPlane: 25 }), down(23300), down(23900), // out to the side
    up(25700), up(27200), down(29000), down(29600), // clean
  ];
}
