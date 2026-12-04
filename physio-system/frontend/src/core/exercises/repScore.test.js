import { describe, expect, it } from "vitest";
import { meanScore, scoreRepetition } from "./repScore.js";
import * as shoulderFlexion from "./shoulderFlexion.js";
import { bodyTimeline } from "../testing/syntheticBody.js";

describe("per-repetition form score", () => {
  it("gives 100 to a clean repetition", () => {
    expect(scoreRepetition({ durationMs: 4000, errors: [] })).toBe(100);
  });

  it("takes off little for a brief fault and more for one held throughout", () => {
    const brief = scoreRepetition({ durationMs: 4000, errors: ["ELBOW_BENT"], errorMs: { ELBOW_BENT: 200 } });
    const held = scoreRepetition({ durationMs: 4000, errors: ["ELBOW_BENT"], errorMs: { ELBOW_BENT: 4000 } });
    expect(brief).toBeGreaterThan(85);
    expect(held).toBe(70);
    expect(brief).toBeGreaterThan(held);
  });

  it("scales a partial repetition by how far it got and never goes below 0", () => {
    expect(scoreRepetition({ durationMs: 3000, errors: ["PARTIAL_RANGE"], rangeRatio: 0.7 })).toBe(70);
    const many = scoreRepetition({ durationMs: 1000, errors: ["A", "B", "C", "D"], errorMs: { A: 1000, B: 1000, C: 1000, D: 1000 } });
    expect(many).toBe(0);
  });

  it("averages per session, so a set with faults is not 0% when every rep was mostly right", () => {
    expect(meanScore([])).toBeNull();
    expect(meanScore([70, 80, 90])).toBe(80);
  });
});

describe("analyzers report the score", () => {
  const pose = (f, x = {}) => ({ view: "SIDE", cameraSide: "right", rightArmPlane: 90, rightArmElev: 5 + 93 * f, rightElbow: 176, ...x });
  function set(extraAtTop) {
    const kf = [{ at: 0, ...pose(0) }, { at: 1200, ...pose(0) }];
    let t = 1500;
    for (let i = 0; i < 2; i++) {
      kf.push({ at: t, ...pose(0) }, { at: t + 1500, ...pose(1, extraAtTop) }, { at: t + 4000, ...pose(1, extraAtTop) }, { at: t + 5500, ...pose(0) });
      t += 6100;
    }
    kf.push({ at: t, ...pose(0) });
    const ev = shoulderFlexion.createEvaluator({}, { targetReps: 10 });
    const events = bodyTimeline(kf, 30).flatMap((f) => ev.update(f).events);
    return { ev, reps: events.filter((e) => e.type === "REP_COMPLETED") };
  }

  it("scores clean repetitions 100", () => {
    const { ev, reps } = set({});
    expect(reps.map((r) => r.score)).toEqual([100, 100]);
    expect(ev.summaryMetrics().formScorePct).toBe(100);
  });

  it("gives a bent-elbow set partial credit instead of 0%", () => {
    const { ev, reps } = set({ rightElbow: 120 });
    expect(reps.every((r) => !r.correct)).toBe(true); // still flagged for the physiotherapist
    const pct = ev.summaryMetrics().formScorePct;
    expect(pct).toBeGreaterThan(50);
    expect(pct).toBeLessThan(100);
  });
});
