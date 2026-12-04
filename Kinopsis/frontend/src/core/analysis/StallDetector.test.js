import { describe, expect, it } from "vitest";
import { StallDetector } from "./StallDetector.js";

const feed = (d, fn, ms = 4000) => {
  const out = [];
  for (let t = 0; t <= ms; t += 33) out.push(d.update(t, fn(t)));
  return out;
};

describe("stall detector", () => {
  it("never reports a slow but steady movement as a stall", () => {
    const out = feed(new StallDetector({ windowMs: 1200, minGain: 3 }), (t) => 30 + (10 * t) / 1000);
    expect(out.some(Boolean)).toBe(false);
  });

  it("reports a creep at the limit of range continuously, without flickering", () => {
    const out = feed(new StallDetector({ windowMs: 1200, minGain: 3 }), (t) => 60 + (0.4 * t) / 1000);
    const first = out.indexOf(true);
    expect(first).toBeGreaterThan(0);
    expect(out.slice(first).every(Boolean)).toBe(true);
  });

  it("only reports after a full window has passed", () => {
    const d = new StallDetector({ windowMs: 1200, minGain: 3 });
    expect(d.update(0, 50)).toBe(false);
    expect(d.update(1000, 50)).toBe(false);
    expect(d.update(1200, 50)).toBe(true);
  });

  it("works for movements whose angle decreases", () => {
    const down = new StallDetector({ windowMs: 1200, minGain: 3, direction: -1 });
    expect(feed(down, (t) => 170 - (20 * t) / 1000).some(Boolean)).toBe(false);
  });
});
