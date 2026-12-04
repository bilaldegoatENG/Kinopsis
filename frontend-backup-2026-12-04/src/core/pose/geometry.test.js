import { describe, expect, it } from "vitest";
import { AngleFilter, MedianFilter, angleFromVertical2d, jointAngle, toAspect } from "./geometry.js";

// Reference examples with known answers: validates the joint-angle maths independently of
// any exercise logic.
describe("joint angle maths", () => {
  const O = { x: 0, y: 0 };
  it.each([
    [{ x: 1, y: 0 }, { x: 0, y: 1 }, 90],
    [{ x: 1, y: 0 }, { x: -1, y: 0 }, 180],
    [{ x: 1, y: 0 }, { x: 1, y: 1 }, 45],
    [{ x: 1, y: 0 }, { x: 2, y: 0 }, 0],
    [{ x: 1, y: 0 }, { x: -1, y: Math.sqrt(3) }, 120],
  ])("angle at the joint between %o and %o is %d deg", (a, c, expected) => {
    expect(jointAngle(a, O, c)).toBeCloseTo(expected, 6);
  });

  it("uses all three dimensions when z is present", () => {
    expect(jointAngle({ x: 1, y: 0, z: 0 }, { x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 1 })).toBeCloseTo(90, 6);
  });

  it("returns NaN for a degenerate (zero-length) segment instead of a misleading angle", () => {
    expect(jointAngle(O, O, { x: 1, y: 0 })).toBeNaN();
  });

  it("measures trunk lean from vertical with image y pointing down", () => {
    expect(angleFromVertical2d({ x: 0, y: 1 }, { x: 0, y: 0 })).toBeCloseTo(0, 6);
    expect(angleFromVertical2d({ x: 0, y: 1 }, { x: 1, y: 0 })).toBeCloseTo(45, 6);
  });

  it("corrects aspect-ratio skew of normalized coordinates", () => {
    // A true 45 deg angle in a 16:9 frame is NOT 45 deg in normalized [0,1] coordinates.
    const a = { x: 0.5 + 0.1, y: 0.5 };
    const c = { x: 0.5 + 0.1, y: 0.5 + (0.1 * 16) / 9 };
    const b = { x: 0.5, y: 0.5 };
    const px = (p) => toAspect(p, 1600, 900);
    expect(jointAngle(px(a), px(b), px(c))).toBeCloseTo(45, 6);
  });
});

describe("signal filters", () => {
  it("median filter rejects a two-frame spike", () => {
    const f = new MedianFilter(5, 200);
    const xs = [10, 10, 10, 90, 90, 10, 10];
    const out = xs.map((x, i) => f.update(x, i * 33));
    expect(Math.max(...out)).toBe(10);
  });

  it("median filter follows a genuine step change after a short delay", () => {
    const f = new MedianFilter(5, 200);
    const out = [10, 10, 10, 60, 60, 60, 60].map((x, i) => f.update(x, i * 33));
    expect(out[out.length - 1]).toBe(60);
  });

  it("angle filter ignores missing samples and restarts after a long gap", () => {
    const f = new AngleFilter();
    f.update(10, 0);
    expect(f.update(NaN, 33)).toBe(10);
    expect(f.update(80, 2000)).toBe(80); // gap > resetAfterMs: no stale averaging
  });
});
