import { describe, expect, it } from "vitest";
import * as kneeExtension from "./kneeExtensionSeated.js";
import * as miniSquat from "./miniSquat.js";
import * as hipAbduction from "./hipAbductionStanding.js";
import * as elbowFlexion from "./elbowFlexion.js";
import * as shoulderFlexion from "./shoulderFlexion.js";
import { getAnalyzer } from "./registry.js";
import { bodyTimeline } from "../testing/syntheticBody.js";
import { LANDMARK as L } from "../pose/landmarks.js";

// Every exercise is driven by synthetic full-body poses (core/testing/syntheticBody.js, itself
// validated in syntheticBody.test.js). These test the measurement and decision logic, not
// clinical accuracy on real patients.

function lcg(seed) {
  let s = seed >>> 0;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32);
}
function withNoise(frames, sigma, seed) {
  const r = lcg(seed);
  const g = () => Math.sqrt(-2 * Math.log(r() + 1e-12)) * Math.cos(2 * Math.PI * r());
  const ws = sigma / 0.42; // same noise in metres as in image units
  return frames.map((f) => ({
    ...f,
    landmarks: f.landmarks.map((p) => ({ ...p, x: p.x + sigma * g(), y: p.y + sigma * g() })),
    worldLandmarks: f.worldLandmarks.map((p) => ({ ...p, x: p.x + ws * g(), y: p.y + ws * g(), z: p.z + ws * g() })),
  }));
}
function run(mod, frames, cfg = {}, targetReps = 10) {
  const ev = mod.createEvaluator(cfg, { targetReps });
  const out = frames.map((f) => ev.update(f));
  const events = out.flatMap((o) => o.events);
  return { ev, out, events, last: out[out.length - 1], errors: events.filter((e) => e.type === "ERROR_STARTED").map((e) => e.code) };
}
const timeline = (kf) => bodyTimeline(kf, 30);

/** rest -> move -> hold -> return, repeated; `poseAt(fraction, extra)` builds a keyframe. */
function reps(pose, { count = 2, start = 1500, moveMs = 1500, holdMs = 2500, extraAtTop = {} } = {}) {
  const kf = [{ at: 0, ...pose(0) }, { at: start - 300, ...pose(0) }];
  let t = start;
  for (let i = 0; i < count; i++) {
    kf.push({ at: t, ...pose(0) }, { at: t + moveMs, ...pose(1, extraAtTop) }, { at: t + moveMs + holdMs, ...pose(1, extraAtTop) }, { at: t + 2 * moveMs + holdMs, ...pose(0) });
    t += 2 * moveMs + holdMs + 600;
  }
  kf.push({ at: t, ...pose(0) });
  return kf;
}

// ---- per-exercise pose builders: fraction 0 = start position, 1 = comfortably past target
const SEAT = { view: "SIDE", cameraSide: "left", grounded: false, leftHipFlex: 90, rightHipFlex: 90, rightKnee: 90 };
const kneePose = (f, x = {}) => ({ ...SEAT, leftKnee: 90 + f * 80, ...x });
const squatPose = (f, x = {}) => ({ view: "SIDE", cameraSide: "right", leftHipFlex: 33 * f, rightHipFlex: 33 * f, leftKnee: 176 - 61 * f, rightKnee: 176 - 61 * f, trunkForward: 28 * f, ...x });
const hipPose = (f, x = {}) => ({ view: "FRONT", leftHipAbd: 2, rightHipAbd: 2 + 30 * f, ...x });
const elbowPose = (f, x = {}) => ({ view: "SIDE", cameraSide: "left", leftArmPlane: 90, leftArmElev: 4, leftElbow: 172 - 122 * f, ...x });
const flexPose = (f, x = {}) => ({ view: "SIDE", cameraSide: "right", rightArmPlane: 90, rightArmElev: 5 + 93 * f, rightElbow: 176, ...x });

const CASES = [
  { name: "seated knee extension", mod: kneeExtension, pose: kneePose, side: "left",
    faults: [["TRUNK_SHIFT", { trunkForward: -22 }], ["THIGH_LIFT", { leftHipFlex: 110 }]],
    short: (f) => kneePose(f * 0.55) },
  { name: "mini squat", mod: miniSquat, pose: squatPose, side: "right",
    faults: [["CHEST_FORWARD", { trunkForward: 58 }], ["TOO_FAR", { leftKnee: 75, rightKnee: 75, leftHipFlex: 50, rightHipFlex: 50 }], ["HEELS_LIFT", { heelLift: 0.08 }]],
    short: (f) => squatPose(f * 0.45) },
  { name: "standing hip abduction", mod: hipAbduction, pose: hipPose, side: null,
    faults: [["TRUNK_LEAN", { trunkLateral: -16 }], ["KNEE_BENT", { rightKnee: 130 }], ["LEG_FORWARD", { rightHipAbd: 10, rightHipFlex: 45 }], ["TOO_FAR", { rightHipAbd: 55 }]],
    short: (f) => hipPose(f * 0.5) },
  { name: "elbow flexion", mod: elbowFlexion, pose: elbowPose, side: "left",
    faults: [["ELBOW_DRIFT", { leftArmElev: 45 }], ["TRUNK_SWING", { trunkForward: -15 }]],
    short: (f) => elbowPose(f * 0.5) },
  { name: "forward shoulder raise", mod: shoulderFlexion, pose: flexPose, side: "right",
    faults: [["ELBOW_BENT", { rightElbow: 120 }], ["TRUNK_SHIFT", { trunkForward: -18 }], ["ARM_TO_SIDE", { rightArmPlane: 20 }], ["TOO_FAR", { rightArmElev: 140 }]],
    short: (f) => flexPose(f * 0.55) },
];

describe.each(CASES)("$name analyzer", ({ mod, pose, side, faults, short }) => {
  it("is registered under its analyzer key", () => {
    expect(getAnalyzer(mod.ANALYZER_KEY)).toBe(mod);
  });

  it("counts clean repetitions as correct, with no corrections", () => {
    const { last, events, errors } = run(mod, timeline(reps(pose)));
    expect(errors).toEqual([]);
    expect(last.repCount).toBe(2);
    expect(last.correctReps).toBe(2);
    expect(events.some((e) => e.type === "READY")).toBe(true);
    expect(last.phase).toBe("REST");
  });

  it("analyses the side facing the camera", () => {
    const { last } = run(mod, timeline(reps(pose, { count: 1 })));
    expect(last.side).toBe(side);
  });

  for (const [code, extra] of faults) {
    it(`flags ${code} and marks the repetition incorrect`, () => {
      const { last, errors, events } = run(mod, timeline(reps(pose, { count: 1, extraAtTop: extra })));
      expect(errors).toContain(code);
      const done = events.find((e) => e.type === "REP_COMPLETED");
      if (done) expect(done.correct).toBe(false);
      expect(last.correctReps).toBe(0);
    });
  }

  it("does not count a repetition that stops short, and says so", () => {
    const { last, events, errors } = run(mod, timeline(reps(short, { count: 1, holdMs: 2500 })));
    expect(last.repCount).toBe(0);
    expect(events.find((e) => e.type === "REP_INCOMPLETE")?.reason).toBe("RANGE_TOO_LOW");
    expect(errors).toContain("RANGE_TOO_LOW");
  });

  it("does not count a repetition without the hold at the target", () => {
    const { last, events } = run(mod, timeline(reps(pose, { count: 1, holdMs: 0, moveMs: 900 })), { holdMs: 1500 });
    expect(last.repCount).toBe(0);
    expect(events.find((e) => e.type === "REP_INCOMPLETE")?.reason).toBe("HOLD_TOO_SHORT");
  });

  it("ignores 1-2 frame landmark glitches at rest", () => {
    const frames = timeline([{ at: 0, ...pose(0) }, { at: 4000, ...pose(0) }]);
    const glitch = timeline([{ at: 0, ...pose(1) }, { at: 100, ...pose(1) }]);
    const i = frames.findIndex((f) => f.t > 2000);
    frames[i] = { ...glitch[0], t: frames[i].t };
    frames[i + 1] = { ...glitch[1], t: frames[i + 1].t };
    const { events, last } = run(mod, frames);
    expect(events.some((e) => /^REP_/.test(e.type))).toBe(false);
    expect(last.phase).toBe("REST");
  });

  it("gives no false corrections and counts every repetition under landmark noise", () => {
    const frames = timeline(reps(pose, { count: 3 }));
    for (let seed = 1; seed <= 20; seed++) {
      const { last, errors } = run(mod, withNoise(frames, 0.004, seed));
      expect({ seed, reps: last.repCount, errors }).toEqual({ seed, reps: 3, errors: [] });
      expect(last.correctReps).toBe(3);
    }
  });

  it("gives no corrections while tracking is lost, and abandons the repetition", () => {
    const hidden = [L.left_knee, L.right_knee, L.left_elbow, L.right_elbow, L.left_hip, L.right_hip];
    const kf = [{ at: 0, ...pose(0) }, { at: 1500, ...pose(0) }, { at: 2500, ...pose(0.6) }, { at: 2600, ...pose(0.6, { hidden }) }, { at: 6000, ...pose(0.6, { hidden }) }];
    const { out, events } = run(mod, timeline(kf));
    const lost = events.findIndex((e) => e.type === "TRACKING_LOST");
    expect(lost).toBeGreaterThan(-1);
    expect(events.slice(lost).some((e) => e.type === "ERROR_STARTED")).toBe(false);
    expect(events.some((e) => e.type === "REP_ABANDONED")).toBe(true);
    expect(out[out.length - 1].status).toBe("UNKNOWN");
  });

  it("respects server-provided overrides", () => {
    const ev = mod.createEvaluator({ holdMs: 4321 }, { targetReps: 3 });
    expect(ev.config.holdMs).toBe(4321);
  });
});

// The simulation scripts are what a user sees in "simulated input" mode: check they show what
// their comments promise (2 clean reps + a corrected fault + an incorrect/short rep).
describe("simulation scripts", () => {
  it.each([
    [kneeExtension, { reps: 3, correct: 2, incomplete: 1, errors: ["TRUNK_SHIFT", "RANGE_TOO_LOW"] }],
    [miniSquat, { reps: 4, correct: 2, incomplete: 0, errors: ["CHEST_FORWARD", "TOO_FAR"] }],
    [hipAbduction, { reps: 4, correct: 2, incomplete: 0, errors: ["TRUNK_LEAN", "KNEE_BENT"] }],
    [elbowFlexion, { reps: 4, correct: 2, incomplete: 0, errors: ["ELBOW_DRIFT", "TRUNK_SWING"] }],
    [shoulderFlexion, { reps: 4, correct: 2, incomplete: 0, errors: ["ELBOW_BENT", "ARM_TO_SIDE"] }],
  ])("%#: %s", (mod, expected) => {
    const { last, errors } = run(mod, timeline(mod.simulationKeyframes()));
    expect(last.repCount).toBe(expected.reps);
    expect(last.correctReps).toBe(expected.correct);
    expect(last.incompleteReps).toBe(expected.incomplete);
    for (const code of expected.errors) expect(errors).toContain(code);
  });
});

describe("session summary metrics", () => {
  it.each([
    [kneeExtension, kneePose, "meanPeakKneeExtensionDeg", 170],
    [miniSquat, squatPose, "meanPeakKneeFlexionDeg", 65], // knee interior 115 -> 65 flexion
    [hipAbduction, hipPose, "meanPeakHipAbductionDeg", 32],
    [elbowFlexion, elbowPose, "meanPeakElbowFlexionDeg", 130], // interior 50 -> 130 flexion
    [shoulderFlexion, flexPose, "meanPeakShoulderFlexionDeg", 98],
  ])("%#: reports %s in clinical terms", (mod, pose, key, expected) => {
    const { ev } = run(mod, timeline(reps(pose)));
    expect(ev.summaryMetrics()[key]).toBeCloseTo(expected, 0);
  });
});
