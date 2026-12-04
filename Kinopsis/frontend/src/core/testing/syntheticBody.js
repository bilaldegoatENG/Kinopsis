// Full-body synthetic MediaPipe-shaped poses, built from joint angles in 3D and projected for a
// FRONT or SIDE camera. Produces both image landmarks (normalized, as PoseLandmarker returns)
// and world landmarks (metres, hip-centred), so analyzers that use 3D joint angles are exercised
// too. Used by unit tests and by the "simulated input" mode. Not real patient data.
//
// Body frame (metres): X = the person's left, Y = down, Z = the person's front.
// All angles in degrees.

import { LANDMARK as L, LANDMARK_COUNT } from "../pose/landmarks.js";

const DEG = Math.PI / 180;

const SEG = { torso: 0.5, shoulderHalf: 0.19, hipHalf: 0.1, upperArm: 0.3, forearm: 0.27, thigh: 0.44, shank: 0.42, neck: 0.22 };

const add = (a, b) => ({ x: a.x + b.x, y: a.y + b.y, z: a.z + b.z });
const scale = (a, s) => ({ x: a.x * s, y: a.y * s, z: a.z * s });
const dot = (a, b) => a.x * b.x + a.y * b.y + a.z * b.z;
const cross = (a, b) => ({ x: a.y * b.z - a.z * b.y, y: a.z * b.x - a.x * b.z, z: a.x * b.y - a.y * b.x });
const unit = (a) => scale(a, 1 / (Math.hypot(a.x, a.y, a.z) || 1));

/** Rodrigues rotation of v about unit axis k by `deg` degrees. */
function rotate(v, k, deg) {
  const a = deg * DEG;
  const c = Math.cos(a);
  const s = Math.sin(a);
  return add(add(scale(v, c), scale(cross(k, v), s)), scale(k, dot(k, v) * (1 - c)));
}

const X = { x: 1, y: 0, z: 0 };
const Y = { x: 0, y: 1, z: 0 };
const Z = { x: 0, y: 0, z: 1 };

/**
 * @param {object} pose
 * @param {"FRONT"|"SIDE"} [pose.view="FRONT"]
 * @param {"left"|"right"} [pose.cameraSide="left"] SIDE view: which side of the person faces the camera
 * @param {number} [pose.trunkForward=0] forward lean of the trunk (+ = shoulders forward)
 * @param {number} [pose.trunkLateral=0] sideways lean of the trunk
 * @param {number} [pose.leftArmElev=5] / rightArmElev  arm angle from the trunk line
 * @param {number} [pose.leftArmPlane=0] / rightArmPlane 0 = out to the side (abduction), 90 = forward (flexion)
 * @param {number} [pose.leftElbow=178] / rightElbow interior elbow angle; flexion brings the hand forward/up
 * @param {number} [pose.leftHipFlex=0] / rightHipFlex thigh forward from vertical (90 = seated)
 * @param {number} [pose.leftHipAbd=0] / rightHipAbd thigh out to the side
 * @param {number} [pose.leftKnee=178] / rightKnee interior knee angle; flexion takes the heel back
 * @param {boolean} [pose.grounded=true] keep the feet on the floor (standing / squatting); false = hips fixed (seated)
 * @param {number} [pose.heelLift=0] metres the heels rise (squat compensation)
 * @param {number} [pose.visibility=0.95]
 * @param {number} [pose.farVisibility=0.5] SIDE view: visibility of the far side's limbs
 * @param {number[]} [pose.hidden] landmark indices reported as not visible
 * @returns {{landmarks: Array, worldLandmarks: Array}}
 */
export const BODY_DEFAULTS = Object.freeze({
  view: "FRONT", cameraSide: "left", trunkForward: 0, trunkLateral: 0,
  leftArmElev: 5, rightArmElev: 5, leftArmPlane: 0, rightArmPlane: 0, leftElbow: 178, rightElbow: 178,
  leftHipFlex: 0, rightHipFlex: 0, leftHipAbd: 0, rightHipAbd: 0, leftKnee: 178, rightKnee: 178,
  grounded: true, heelLift: 0, visibility: 0.95, farVisibility: 0.5, hidden: [],
});

export function syntheticBody(pose = {}) {
  const p = { ...BODY_DEFAULTS, ...pose };
  const W = new Array(LANDMARK_COUNT).fill(null);
  const hipC = { x: 0, y: 0, z: 0 };

  // Trunk: forward lean is a rotation about X (shoulders toward +Z), lateral about Z.
  const trunkRot = (v) => rotate(rotate(v, X, -p.trunkForward), Z, -p.trunkLateral);
  const up = trunkRot({ x: 0, y: -1, z: 0 });
  const trunkDown = scale(up, -1);
  const lateral = trunkRot(X);
  const forward = trunkRot(Z);
  const shoulderC = add(hipC, scale(up, SEG.torso));
  const shoulder = { left: add(shoulderC, scale(lateral, SEG.shoulderHalf)), right: add(shoulderC, scale(lateral, -SEG.shoulderHalf)) };
  const head = add(shoulderC, scale(up, SEG.neck));
  W[L.nose] = add(head, scale(forward, 0.1));
  W[L.left_ear] = add(head, scale(lateral, 0.07));
  W[L.right_ear] = add(head, scale(lateral, -0.07));
  for (const [i, s] of [[L.left_eye, 1], [L.left_eye_inner, 1], [L.left_eye_outer, 1], [L.right_eye, -1], [L.right_eye_inner, -1], [L.right_eye_outer, -1]]) {
    W[i] = add(add(head, scale(forward, 0.09)), add(scale(lateral, 0.035 * s), scale(up, 0.03)));
  }
  W[L.mouth_left] = add(W[L.nose], add(scale(lateral, 0.025), scale(up, -0.04)));
  W[L.mouth_right] = add(W[L.nose], add(scale(lateral, -0.025), scale(up, -0.04)));

  for (const side of ["left", "right"]) {
    const o = side === "left" ? 1 : -1;
    const cap = side === "left" ? "left" : "right";
    // ---- arm (relative to the trunk)
    const e = p[`${cap}ArmElev`];
    const plane = p[`${cap}ArmPlane`];
    const out = scale(lateral, o);
    const armDir = unit(add(scale(trunkDown, Math.cos(e * DEG)), scale(add(scale(out, Math.cos(plane * DEG)), scale(forward, Math.sin(plane * DEG))), Math.sin(e * DEG))));
    const sh = shoulder[side];
    const elbow = add(sh, scale(armDir, SEG.upperArm));
    // Elbow flexion folds the forearm toward the front, about the axis perpendicular to the
    // upper arm and the forward direction (the trunk's lateral axis if the arm points forward).
    const axis = Math.abs(dot(armDir, forward)) > 0.99 ? lateral : unit(cross(armDir, forward));
    const foreDir = rotate(armDir, axis, 180 - p[`${cap}Elbow`]);
    const wrist = add(elbow, scale(foreDir, SEG.forearm));
    W[L[`${side}_shoulder`]] = sh;
    W[L[`${side}_elbow`]] = elbow;
    W[L[`${side}_wrist`]] = wrist;
    W[L[`${side}_pinky`]] = add(wrist, scale(foreDir, 0.07));
    W[L[`${side}_index`]] = add(wrist, add(scale(foreDir, 0.08), scale(out, 0.01)));
    W[L[`${side}_thumb`]] = add(wrist, add(scale(foreDir, 0.05), scale(forward, 0.02)));

    // ---- leg (relative to the pelvis, which stays upright)
    const hip = add(hipC, scale(X, SEG.hipHalf * o));
    const abd = p[`${cap}HipAbd`];
    const legRot = (v) => rotate(v, Z, -abd * o);
    const thighDir = legRot(rotate(Y, X, p[`${cap}HipFlex`]));
    const kneeAxis = legRot(X);
    const shankDir = rotate(thighDir, kneeAxis, -(180 - p[`${cap}Knee`]));
    const knee = add(hip, scale(thighDir, SEG.thigh));
    const ankle = add(knee, scale(shankDir, SEG.shank));
    W[L[`${side}_hip`]] = hip;
    W[L[`${side}_knee`]] = knee;
    W[L[`${side}_ankle`]] = ankle;
    W[L[`${side}_heel`]] = add(ankle, { x: 0, y: 0.05 - p.heelLift, z: -0.05 });
    W[L[`${side}_foot_index`]] = add(ankle, { x: 0.02 * o, y: 0.07, z: 0.16 });
  }

  // Feet on the floor: shift the whole body so the lower toe touches y = floor.
  const shift = p.grounded ? 0.95 - Math.max(W[L.left_foot_index].y, W[L.right_foot_index].y) : 0.45;
  const world = W.map((q) => ({ x: q.x, y: q.y + shift - 0.45, z: q.z })); // hip-centred-ish metres

  // ---- projection to normalized image coordinates
  const S = 0.42; // image units per metre (whole body fits in frame)
  const facing = p.cameraSide === "left" ? -1 : 1; // which way the person faces in the image
  const near = p.cameraSide;
  const landmarks = W.map((q, i) => {
    const yImg = 0.52 + S * (q.y + shift); // floor at ~0.92, raised hands at ~0.08
    const xImg = p.view === "SIDE" ? 0.5 + S * q.z * facing : 0.5 + S * q.x;
    const zImg = p.view === "SIDE" ? -q.x * (near === "left" ? 1 : -1) * S : -q.z * S;
    let visibility = p.visibility;
    if (p.view === "SIDE" && !isNearSide(i, near) && !isMidline(i)) visibility = p.farVisibility;
    if (p.hidden.includes(i)) visibility = 0.1;
    return { x: xImg, y: yImg, z: zImg, visibility };
  });
  return { landmarks, worldLandmarks: world.map((q) => ({ ...q, visibility: 0.95 })) };
}

function isMidline(i) {
  return i === L.nose || i === L.mouth_left || i === L.mouth_right;
}

function isNearSide(i, side) {
  const name = Object.keys(L).find((k) => L[k] === i) || "";
  return name.startsWith(`${side}_`);
}

/**
 * Timeline of frames from keyframes, linearly interpolating every numeric field.
 * @param {Array<{at:number} & object>} keyframes
 * @param {number} [fps=30]
 */
export function bodyTimeline(keyframes, fps = 30) {
  const frames = [];
  const dt = 1000 / fps;
  const end = keyframes[keyframes.length - 1].at;
  let k = 0;
  for (let t = 0; t <= end + 1e-6; t += dt) {
    while (k < keyframes.length - 2 && t > keyframes[k + 1].at) k++;
    // A field missing from a keyframe means "the default", so it is interpolated from/to the
    // default instead of jumping.
    const a = { ...BODY_DEFAULTS, ...keyframes[k] };
    const b = { ...BODY_DEFAULTS, ...keyframes[Math.min(k + 1, keyframes.length - 1)] };
    const span = b.at - a.at;
    const u = span > 0 ? Math.min(1, Math.max(0, (t - a.at) / span)) : 1;
    const pose = {};
    for (const key of Object.keys(a)) {
      if (key === "at") continue;
      if (typeof a[key] === "number" && typeof b[key] === "number") pose[key] = a[key] + (b[key] - a[key]) * u;
      else pose[key] = u < 1 ? a[key] : b[key];
    }
    const { landmarks, worldLandmarks } = syntheticBody(pose);
    frames.push({ t, landmarks, worldLandmarks, width: 1, height: 1 });
  }
  return frames;
}
