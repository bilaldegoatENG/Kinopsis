// Shared repetition engine for single-primary-angle exercises (knee extension, squat, elbow
// flexion, ...). An exercise module supplies WHAT to measure and WHICH faults to look for; the
// engine supplies the behaviour every analyzer must have, implemented once:
//
//   * no evaluation from untrusted landmarks; brief dropouts tolerated, long ones abandon the rep
//   * side-view exercises pick the side facing the camera and lock it for the set
//   * angles filtered with AngleFilter (median + EMA), speed from a sliding window
//   * phases  SETUP -> REST -> MOVING -> HOLDING -> RETURNING -> REST
//   * a rep COUNTS only if the primary angle reached the target and was held for holdMs, then
//     returned to the start; it is CORRECT only if no movement error was active during it
//   * "go further" only when progress has stalled (not merely slow), errors debounced by
//     ErrorDetector, everything time-based so frame-rate independent
//
// Primary angle direction is taken from the config: progress = (angle - restAngle) /
// (targetAngle - restAngle), so 0 = start position, 1 = target, for increasing (knee
// extension) or decreasing (squat, elbow flexion) angles alike.

import { assessTracking } from "../analysis/tracking.js";
import { ErrorDetector } from "../analysis/ErrorDetector.js";
import { AngleFilter, RateEstimator } from "../pose/geometry.js";

export const ENGINE_DEFAULTS = Object.freeze({
  minVisibility: 0.6,
  holdMs: 1000,
  startMarginDeg: 5, // must move this far past restAngle before a rep starts (hysteresis)
  holdToleranceDeg: 5, // may sag this much below target while holding
  returnDropDeg: 15, // falling back this far from the best angle = returning
  plateauMs: 1200,
  plateauMinGainDeg: 3,
  maxAngularSpeedDegPerSec: 200,
  errorPersistMs: 400,
  trackingGraceMs: 600,
  abandonRepAfterMs: 2000,
  startHoldMs: 500,
  side: "auto", // side-view exercises: "auto" (side facing the camera), "left" or "right"
});

export const ENGINE_ERRORS = Object.freeze({
  NOT_AT_START: { priority: 90, persistMs: 1500, message: "Go back to the starting position." },
  MOVING_TOO_FAST: { priority: 65, persistMs: 100, message: "Slow down and control the movement." },
  RANGE_TOO_LOW: { priority: 50, persistMs: 0, message: "A little further, if it is comfortable." },
  TOO_FAR: { priority: 70, message: "Not so far. Stop at the target position." },
});

export const ENGINE_PHASES = Object.freeze({
  SETUP: "Get into position",
  REST: "Starting position",
  MOVING: "Moving",
  HOLDING: "Holding",
  RETURNING: "Returning",
});

/**
 * @param {object} spec exercise definition (see the modules next to this file)
 * @param {object} overrides analysisConfig from the backend, merged over spec.defaultConfig
 * @param {{targetReps?: number}} options
 */
export function createRepEngine(spec, overrides = {}, { targetReps = 10 } = {}) {
  const cfg = { ...ENGINE_DEFAULTS, ...spec.defaultConfig, ...(overrides || {}) };
  const catalog = spec.errorCatalog;
  const errors = new ErrorDetector(catalog, { persistMs: cfg.errorPersistMs });
  const range = cfg.targetAngle - cfg.restAngle;
  const dir = Math.sign(range) || 1;
  const progressOf = (a) => (a - cfg.restAngle) / range;
  const toleranceP = cfg.holdToleranceDeg / Math.abs(range);
  const returnP = cfg.returnDropDeg / Math.abs(range);
  const startP = cfg.startMarginDeg / Math.abs(range);

  let filters = {};
  const rate = new RateEstimator(200);
  const st = {
    phase: "SETUP",
    side: spec.sided && cfg.side !== "auto" ? cfg.side : null,
    sideLocked: spec.sided && cfg.side !== "auto",
    restSince: null,
    trackingLost: true,
    everTracked: false,
    lastTrackedT: null,
    rep: null,
    repCount: 0,
    correctReps: 0,
    incompleteReps: 0,
    setCompleteAnnounced: false,
    baseline: null,
    peaks: [],
  };

  const required = (side) => spec.required(side);

  function chooseSide(landmarks) {
    if (!spec.sided) return null;
    if (st.sideLocked && st.side) return st.side;
    // Side facing the camera = the side whose required landmarks MediaPipe sees best.
    let best = st.side ?? "left";
    let bestQ = -1;
    for (const side of ["left", "right"]) {
      const q = assessTracking(landmarks, required(side), { minVisibility: cfg.minVisibility }).quality;
      if (q > bestQ + 0.02) {
        best = side;
        bestQ = q;
      }
    }
    if (best !== st.side) {
      st.side = best;
      filters = {}; // never blend angles from the two sides
      rate.reset();
    }
    return best;
  }

  function smooth(raw, t) {
    const out = {};
    for (const [k, v] of Object.entries(raw)) {
      if (typeof v !== "number") {
        out[k] = v;
        continue;
      }
      filters[k] ??= new AngleFilter();
      out[k] = filters[k].update(v, t);
    }
    return out;
  }

  function snapshot(t, extra) {
    return {
      t,
      analyzerKey: spec.analyzerKey,
      phase: st.phase,
      phaseLabel: ENGINE_PHASES[st.phase],
      repCount: st.repCount,
      correctReps: st.correctReps,
      incompleteReps: st.incompleteReps,
      targetReps,
      side: st.side,
      ...extra,
    };
  }

  function newRep(t, a, p) {
    return { start: t, peak: a, peakP: p, reachedTarget: false, holdStart: null, holdAchieved: false, errors: new Set(), plateauRef: a, plateauSince: t };
  }

  function update(frame) {
    const t = frame.t;
    const events = [];
    const side = frame.landmarks ? chooseSide(frame.landmarks) : st.side;
    const req = required(side);
    const tracking = assessTracking(frame.landmarks, req, { minVisibility: cfg.minVisibility });

    if (!tracking.trackable) {
      const sinceTracked = st.lastTrackedT == null ? Infinity : t - st.lastTrackedT;
      const message = spec.trackingMessage(tracking, side);
      if (!st.trackingLost && sinceTracked >= cfg.trackingGraceMs) {
        st.trackingLost = true;
        errors.clear();
        events.push({ type: "TRACKING_LOST", t, message });
      }
      if (st.trackingLost && st.rep && sinceTracked >= cfg.abandonRepAfterMs) {
        st.rep = null;
        st.phase = "SETUP";
        st.restSince = null;
        if (cfg.side === "auto") st.sideLocked = false;
        events.push({ type: "REP_ABANDONED", t });
      }
      return snapshot(t, {
        trackable: false,
        trackingQuality: tracking.quality,
        trackingIssue: st.trackingLost ? { code: tracking.reason, message } : null,
        status: "UNKNOWN",
        activeErrors: [],
        metrics: null,
        highlight: tracking.missing,
        events,
      });
    }

    if (st.trackingLost) {
      st.trackingLost = false;
      events.push({ type: st.everTracked ? "TRACKING_RESTORED" : "TRACKING_ACQUIRED", t });
      st.everTracked = true;
    }
    st.lastTrackedT = t;

    const v = smooth(spec.measure(frame, side, cfg), t);
    const a = v.primary;
    const p = progressOf(a);
    const speed = rate.update(a, t);
    const conditions = [];
    const prevPhase = st.phase;

    switch (st.phase) {
      case "SETUP":
        if (p <= 0) {
          st.restSince ??= t;
          if (t - st.restSince >= cfg.startHoldMs) {
            st.phase = "REST";
            st.baseline = { ...v };
            if (spec.sided) st.sideLocked = true;
            events.push({ type: "READY", t, side });
          }
        } else {
          st.restSince = null;
          conditions.push({ code: "NOT_AT_START" });
        }
        break;
      case "REST":
        for (const [k, x] of Object.entries(v)) {
          if (typeof x === "number" && Number.isFinite(x)) st.baseline[k] = Number.isFinite(st.baseline[k]) ? 0.9 * st.baseline[k] + 0.1 * x : x;
        }
        if (p > startP) {
          st.phase = "MOVING";
          st.rep = newRep(t, a, p);
        }
        break;
      case "MOVING": {
        const rep = st.rep;
        if (p > rep.peakP) {
          rep.peakP = p;
          rep.peak = a;
        }
        if (p >= 1) {
          enterHold(t, rep);
        } else if (p < rep.peakP - returnP) {
          st.phase = "RETURNING";
        } else {
          if ((a - rep.plateauRef) * dir > cfg.plateauMinGainDeg) {
            rep.plateauRef = a;
            rep.plateauSince = t;
          }
          if (p > 0.25 && t - rep.plateauSince >= cfg.plateauMs) conditions.push({ code: "RANGE_TOO_LOW", detail: spec.rangeDetail?.(side) });
        }
        break;
      }
      case "HOLDING": {
        const rep = st.rep;
        if (p > rep.peakP) {
          rep.peakP = p;
          rep.peak = a;
        }
        if (p >= 1 - toleranceP) {
          if (!rep.holdAchieved && t - rep.holdStart >= cfg.holdMs) {
            rep.holdAchieved = true;
            events.push({ type: "HOLD_COMPLETE", t, repNumber: st.repCount + 1 });
          }
        } else {
          st.phase = "RETURNING";
        }
        break;
      }
      case "RETURNING": {
        const rep = st.rep;
        if (!rep.holdAchieved && p >= 1) {
          enterHold(t, rep);
        } else if (p <= 0) {
          st.phase = "REST";
          finishRep(t, rep, events);
          st.rep = null;
        }
        break;
      }
      default:
        break;
    }

    if (st.phase === "MOVING" || st.phase === "HOLDING" || st.phase === "RETURNING") {
      if (cfg.maxAngle != null && (a - cfg.maxAngle) * dir > 0) conditions.push({ code: "TOO_FAR", detail: spec.tooFarDetail?.(side) });
      if (Math.abs(speed) > cfg.maxAngularSpeedDegPerSec) conditions.push({ code: "MOVING_TOO_FAST" });
      conditions.push(...spec.checks({ v, base: st.baseline, cfg, side, phase: st.phase, progress: p }));
    }

    const { active, started, resolved } = errors.update(t, conditions);
    for (const e of started) events.push({ type: "ERROR_STARTED", t, code: e.code, message: e.message, priority: e.priority, side: e.detail?.side ?? side });
    for (const e of resolved) events.push({ type: "ERROR_RESOLVED", t, code: e.code, durationMs: e.durationMs });
    if (st.rep) for (const e of active) st.rep.errors.add(e.code);
    if (prevPhase !== st.phase) events.push({ type: "PHASE_CHANGED", t, from: prevPhase, to: st.phase });

    if (!st.setCompleteAnnounced && st.repCount >= targetReps) {
      st.setCompleteAnnounced = true;
      events.push({ type: "SET_COMPLETE", t, repCount: st.repCount, correctReps: st.correctReps });
    }

    return snapshot(t, {
      trackable: true,
      trackingQuality: tracking.quality,
      trackingIssue: null,
      status: active.length ? "INCORRECT" : "CORRECT",
      activeErrors: active,
      metrics: {
        primaryDeg: round1(a),
        progressToTarget: Math.max(0, Math.min(1, p)),
        angularSpeedDegPerSec: round1(speed),
        side,
        values: Object.fromEntries(Object.entries(v).map(([k, x]) => [k, typeof x === "number" ? round1(x) : x])),
        display: [
          ...(side ? [{ label: "Side", value: side === "left" ? "Left" : "Right" }] : []),
          ...spec.display(v, cfg),
          { label: "Target", value: `${Math.round(cfg.targetAngle)}°` },
        ],
      },
      highlight: active.flatMap((e) => e.landmarks),
      events,
    });
  }

  function enterHold(t, rep) {
    st.phase = "HOLDING";
    rep.reachedTarget = true;
    rep.holdStart = t;
    if (cfg.holdMs <= 0) rep.holdAchieved = true;
  }

  function finishRep(t, rep, events) {
    if (rep.holdAchieved) {
      st.repCount += 1;
      const correct = rep.errors.size === 0;
      if (correct) st.correctReps += 1;
      st.peaks.push(rep.peak);
      events.push({ type: "REP_COMPLETED", t, repNumber: st.repCount, correct, errors: [...rep.errors], peakAngle: round1(rep.peak), durationMs: t - rep.start });
    } else {
      st.incompleteReps += 1;
      const reason = rep.reachedTarget ? "HOLD_TOO_SHORT" : "RANGE_TOO_LOW";
      events.push({ type: "REP_INCOMPLETE", t, reason, message: spec.incompleteMessages[reason], peakAngle: round1(rep.peak) });
    }
  }

  return {
    analyzerKey: spec.analyzerKey,
    config: cfg,
    get requiredLandmarks() {
      return required(st.side ?? "left");
    },
    errorCatalog: catalog,
    update,
    summaryMetrics() {
      const peaks = st.peaks;
      const best = peaks.length ? (dir > 0 ? Math.max(...peaks) : Math.min(...peaks)) : null;
      const meanPeak = peaks.length ? peaks.reduce((x, y) => x + y, 0) / peaks.length : null;
      return {
        side: st.side,
        peakPrimaryDeg: round1(best),
        meanPeakPrimaryDeg: round1(meanPeak),
        ...(spec.metricKey ? { [spec.metricKey]: round1(meanPeak) } : {}),
        incompleteReps: st.incompleteReps,
      };
    },
  };
}

export function round1(x) {
  return Number.isFinite(x) ? Math.round(x * 10) / 10 : null;
}

export const fmtDeg = (x) => (Number.isFinite(x) ? `${Math.round(x)}°` : "—");

/** Joint angle source: metric 3D world landmarks when present (flexion can happen in depth). */
export function pointAccessors(frame) {
  const w = frame.width || 1;
  const h = frame.height || 1;
  const lm = frame.landmarks;
  const img = (i) => ({ x: lm[i].x * w, y: lm[i].y * h, z: (lm[i].z ?? 0) * w });
  const W = frame.worldLandmarks && frame.worldLandmarks.length ? frame.worldLandmarks : null;
  return { img, world: W ? (i) => W[i] : img, visible: (i, minVis) => (lm[i]?.visibility ?? 0) >= minVis };
}
