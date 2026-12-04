// "Has the movement stopped progressing?" — used for the live "go a little further" prompt.
//
// Stalled = gained less than `minGain` (in the direction of the movement) over the last
// `windowMs`. A sliding window rather than a timer reset on each gain, so:
//   * a slow but steady movement (e.g. 10°/s) is never a stall;
//   * a patient creeping at the limit of their range (e.g. 0.3°/s) is a continuous stall,
//     instead of a stall that resets and flickers every time a tiny gain crosses the threshold.

export class StallDetector {
  /**
   * @param {{windowMs:number, minGain:number, direction?:number}} opts direction: +1 if the
   *   value should increase, -1 if it should decrease
   */
  constructor({ windowMs, minGain, direction = 1 }) {
    this.windowMs = windowMs;
    this.minGain = minGain;
    this.direction = direction;
    this.samples = [];
  }

  reset() {
    this.samples = [];
  }

  /** @returns {boolean} true when stalled for at least windowMs */
  update(t, value) {
    if (!Number.isFinite(value)) return false;
    this.samples.push({ t, value });
    // Keep exactly one sample at least windowMs old as the comparison point.
    while (this.samples.length > 1 && t - this.samples[1].t >= this.windowMs) this.samples.shift();
    const ref = this.samples[0];
    if (t - ref.t < this.windowMs) return false;
    return (value - ref.value) * this.direction < this.minGain;
  }
}
