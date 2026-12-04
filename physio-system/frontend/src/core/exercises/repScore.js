// Per-repetition form score, 0-100, and the session's average of it ("accuracy").
//
// The old accuracy was "correct reps / reps": one brief fault anywhere in a repetition made it
// worth 0, so a whole set could score 0% while the patient was clearly improving. The score
// below gives partial credit instead:
//
//   * a clean repetition at the target scores 100
//   * a partial-range repetition is scaled by how far it got (reaching 70% of the way = 70)
//   * each movement fault costs ERROR_MIN..ERROR_MAX points depending on how much of the
//     repetition it lasted (a brief slip costs little, a fault held throughout costs most)
//
// Engineering choice, not a validated clinical scale: the physiotherapist reviews the faults.

export const ERROR_MIN = 10; // a fault seen only briefly
export const ERROR_MAX = 30; // a fault present for the whole repetition
const DEFAULT_SHARE = 0.5; // fault without a measured duration

/**
 * @param {object} rep
 * @param {number} rep.durationMs      repetition length
 * @param {Iterable<string>} rep.errors fault codes seen during the repetition
 * @param {Record<string, number>} [rep.errorMs] how long each fault was active
 * @param {number} [rep.rangeRatio]    1 = reached the target; <1 for a partial repetition
 * @param {Iterable<string>} [rep.ignore] codes that are not movement faults (e.g. PARTIAL_RANGE)
 */
export function scoreRepetition({ durationMs, errors, errorMs = {}, rangeRatio = 1, ignore = [] }) {
  const skip = new Set(["PARTIAL_RANGE", "RANGE_TOO_LOW", ...ignore]);
  let score = 100 * Math.max(0, Math.min(1, rangeRatio));
  const dur = Math.max(1, durationMs || 0);
  for (const code of new Set(errors)) {
    if (skip.has(code)) continue;
    const share = errorMs[code] != null ? Math.min(1, errorMs[code] / dur) : DEFAULT_SHARE;
    score -= ERROR_MIN + (ERROR_MAX - ERROR_MIN) * share;
  }
  return Math.max(0, Math.min(100, Math.round(score)));
}

/** Average of the repetition scores, or null before the first counted repetition. */
export function meanScore(scores) {
  return scores.length ? Math.round((scores.reduce((a, b) => a + b, 0) / scores.length) * 10) / 10 : null;
}
