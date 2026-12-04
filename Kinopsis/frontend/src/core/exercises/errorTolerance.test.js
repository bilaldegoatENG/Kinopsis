import { describe, expect, it } from "vitest";
import * as elbowFlexion from "./elbowFlexion.js";
import * as kneeExtension from "./kneeExtensionSeated.js";
import { bodyTimeline } from "../testing/syntheticBody.js";

// The rep engine tolerates normal human and camera error (repEngine.js header): a small miss
// still reaches the target, a controlled short attempt counts as a partial repetition, and
// attempts that consistently stop at the same point move the working target there (within
// the prescription's floor). Driven by synthetic poses, like ruleExercises.test.js.

const elbowAt = (interior, x = {}) => ({ view: "SIDE", cameraSide: "left", leftArmPlane: 90, leftArmElev: 4, leftElbow: interior, ...x });

/** Rest, then one curl per top angle: up, pause at the top, back down. */
function curls(tops, { pauseMs = 1200, moveMs = 1400 } = {}) {
  const kf = [{ at: 0, ...elbowAt(172) }, { at: 1200, ...elbowAt(172) }];
  let t = 1500;
  for (const top of tops) {
    kf.push({ at: t, ...elbowAt(172) }, { at: t + moveMs, ...elbowAt(top) }, { at: t + moveMs + pauseMs, ...elbowAt(top) }, { at: t + 2 * moveMs + pauseMs, ...elbowAt(172) });
    t += 2 * moveMs + pauseMs + 700;
  }
  kf.push({ at: t, ...elbowAt(172) });
  return bodyTimeline(kf, 30);
}

function run(mod, frames, cfg = {}) {
  const ev = mod.createEvaluator(cfg, { targetReps: 10 });
  const out = frames.map((f) => ev.update(f));
  return { ev, last: out[out.length - 1], events: out.flatMap((o) => o.events) };
}

describe("error-tolerant repetition counting", () => {
  it("counts a curl that stops a few degrees short of the target as a full repetition", () => {
    const { last } = run(elbowFlexion, curls([69])); // target 65, tolerance 6
    expect(last.repCount).toBe(1);
    expect(last.correctReps).toBe(1);
    expect(last.partialReps).toBe(0);
  });

  it("counts a controlled but short curl as a partial repetition and explains it", () => {
    const { last, events } = run(elbowFlexion, curls([92])); // ~66% of the range, with a pause
    expect(last.repCount).toBe(1);
    expect(last.correctReps).toBe(0);
    expect(last.partialReps).toBe(1);
    const rep = events.find((e) => e.type === "REP_COMPLETED");
    expect(rep.partial).toBe(true);
    expect(rep.errors).toContain("PARTIAL_RANGE");
    expect(events.find((e) => e.type === "REP_FEEDBACK")?.message).toMatch(/^Counted\./);
  });

  it("does not count a small movement that barely starts", () => {
    const { last, events } = run(elbowFlexion, curls([120]));
    expect(last.repCount).toBe(0);
    expect(events.find((e) => e.type === "REP_INCOMPLETE")?.reason).toBe("RANGE_TOO_LOW");
  });

  it("does not count a short attempt without a pause at its highest point", () => {
    const { last } = run(elbowFlexion, curls([92], { pauseMs: 0, moveMs: 900 }));
    expect(last.repCount).toBe(0);
  });

  it("adapts the working target when attempts consistently stop at the same point", () => {
    const { last, events } = run(elbowFlexion, curls([88, 92, 90, 88, 89]));
    const adapted = events.find((e) => e.type === "TARGET_ADAPTED");
    expect(adapted).toBeDefined();
    expect(adapted.prescribedAngle).toBe(65);
    // Never easier than 75% of the prescribed range: 145 - 0.75 * 80 = 85 degrees.
    expect(adapted.targetAngle).toBeLessThanOrEqual(85.1);
    // After adapting, the same effort is a full, correct repetition.
    const after = events.filter((e) => e.type === "REP_COMPLETED" && e.t > adapted.t);
    expect(after.length).toBe(2);
    expect(after.every((e) => e.correct && !e.partial)).toBe(true);
    expect(last.repCount).toBe(5);
    expect(last.workingTargetDeg).toBeCloseTo(adapted.targetAngle, 1);
    expect(run(elbowFlexion, curls([88, 92, 90, 88, 89])).ev.summaryMetrics().targetAdapted).toBe(true);
  });

  it("does not adapt to scattered attempts", () => {
    const { events } = run(elbowFlexion, curls([88, 110, 92, 115]));
    expect(events.some((e) => e.type === "TARGET_ADAPTED")).toBe(false);
  });

  it("can be made strict again per patient by the physiotherapist", () => {
    const strict = { rangeToleranceDeg: 0, partialRepProgress: null, adaptiveTarget: false };
    const { last, events } = run(elbowFlexion, curls([69, 92, 90, 91, 92]), strict);
    expect(last.repCount).toBe(0);
    expect(events.some((e) => e.type === "TARGET_ADAPTED")).toBe(false);
  });

  it("applies to the other rule-based exercises too", () => {
    const seat = { view: "SIDE", cameraSide: "left", grounded: false, leftHipFlex: 90, rightHipFlex: 90, rightKnee: 90 };
    const kf = [{ at: 0, ...seat, leftKnee: 90 }, { at: 1200, ...seat, leftKnee: 90 },
      { at: 1500, ...seat, leftKnee: 90 }, { at: 2900, ...seat, leftKnee: 90 + 0.72 * 80 }, { at: 4100, ...seat, leftKnee: 90 + 0.72 * 80 }, { at: 5500, ...seat, leftKnee: 90 },
      { at: 7000, ...seat, leftKnee: 90 }];
    const ev = kneeExtension.createEvaluator({}, {});
    const out = bodyTimeline(kf, 30).map((f) => ev.update(f));
    const last = out[out.length - 1];
    // Either a full rep (if 72% of the pose range reaches the knee target) or a partial one: never lost.
    expect(last.repCount).toBe(1);
  });
});
