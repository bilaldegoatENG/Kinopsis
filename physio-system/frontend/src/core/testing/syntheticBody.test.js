import { describe, expect, it } from "vitest";
import { syntheticBody } from "./syntheticBody.js";
import { jointAngle, angleFromVertical2d, angleBetween, sub, mid } from "../pose/geometry.js";
import { LANDMARK as L } from "../pose/landmarks.js";

// The generator is test infrastructure for every analyzer, so check it reproduces the joint
// angles it is asked for, both in 3D (world landmarks) and in the 2D image of a side camera
// (sagittal-plane motion projects without distortion there).

const ang = (pts, a, b, c) => jointAngle(pts[a], pts[b], pts[c]);

describe("synthetic full-body pose generator", () => {
  it.each([170, 120, 90, 60])("reproduces knee angle %d in 3D and in a side view", (knee) => {
    const { landmarks, worldLandmarks } = syntheticBody({ view: "SIDE", leftKnee: knee, leftHipFlex: 30 });
    expect(ang(worldLandmarks, L.left_hip, L.left_knee, L.left_ankle)).toBeCloseTo(knee, 3);
    expect(ang(landmarks, L.left_hip, L.left_knee, L.left_ankle)).toBeCloseTo(knee, 3);
  });

  it.each([170, 120, 60])("reproduces elbow angle %d (forearm folds forward)", (elbow) => {
    const { landmarks, worldLandmarks } = syntheticBody({ view: "SIDE", leftElbow: elbow, leftArmPlane: 90 });
    expect(ang(worldLandmarks, L.left_shoulder, L.left_elbow, L.left_wrist)).toBeCloseTo(elbow, 3);
    expect(ang(landmarks, L.left_shoulder, L.left_elbow, L.left_wrist)).toBeCloseTo(elbow, 3);
    // Hand is in front of the elbow, not behind it.
    expect(worldLandmarks[L.left_wrist].z).toBeGreaterThan(worldLandmarks[L.left_elbow].z - 1e-9);
  });

  it("reproduces forward arm elevation relative to the trunk in a side view", () => {
    const { landmarks } = syntheticBody({ view: "SIDE", leftArmElev: 90, leftArmPlane: 90 });
    const trunkDown = sub(mid(landmarks[L.left_hip], landmarks[L.right_hip]), mid(landmarks[L.left_shoulder], landmarks[L.right_shoulder]));
    expect(angleBetween(sub(landmarks[L.left_elbow], landmarks[L.left_shoulder]), trunkDown)).toBeCloseTo(90, 3);
  });

  it("reproduces hip abduction in a front view", () => {
    const { landmarks } = syntheticBody({ view: "FRONT", leftHipAbd: 30 });
    const down = { x: 0, y: 1, z: 0 };
    expect(angleBetween(sub(landmarks[L.left_knee], landmarks[L.left_hip]), down)).toBeCloseTo(30, 3);
    // the person's left leg moves to image +x (un-mirrored camera)
    expect(landmarks[L.left_knee].x).toBeGreaterThan(landmarks[L.left_hip].x);
  });

  it("reproduces trunk forward lean in a side view", () => {
    const { landmarks } = syntheticBody({ view: "SIDE", trunkForward: 30 });
    const lean = angleFromVertical2d(mid(landmarks[L.left_hip], landmarks[L.right_hip]), mid(landmarks[L.left_shoulder], landmarks[L.right_shoulder]));
    expect(lean).toBeCloseTo(30, 3);
  });

  it("keeps the feet on the floor when grounded and reports the far side as poorly visible", () => {
    const stand = syntheticBody({ view: "SIDE", cameraSide: "right" });
    const squat = syntheticBody({ view: "SIDE", cameraSide: "right", leftHipFlex: 60, rightHipFlex: 60, leftKnee: 100, rightKnee: 100 });
    expect(squat.landmarks[L.right_foot_index].y).toBeCloseTo(stand.landmarks[L.right_foot_index].y, 6);
    expect(squat.landmarks[L.right_hip].y).toBeGreaterThan(stand.landmarks[L.right_hip].y); // hips went down
    expect(stand.landmarks[L.right_knee].visibility).toBeGreaterThan(0.9);
    expect(stand.landmarks[L.left_knee].visibility).toBeLessThan(0.6);
  });

  it("keeps every landmark inside the image for typical poses", () => {
    for (const pose of [{}, { view: "SIDE", leftArmElev: 160, leftArmPlane: 90, rightArmElev: 160, rightArmPlane: 90 }, { view: "SIDE", grounded: false, leftHipFlex: 90, rightHipFlex: 90, leftKnee: 90, rightKnee: 90 }]) {
      for (const p of syntheticBody(pose).landmarks) {
        expect(p.x).toBeGreaterThan(0);
        expect(p.x).toBeLessThan(1);
        expect(p.y).toBeGreaterThan(0);
        expect(p.y).toBeLessThan(1);
      }
    }
  });
});
