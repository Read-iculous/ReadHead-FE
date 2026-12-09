"""GZ-001 step 2: generate the parity dataset - the ground truth for the TS
preprocessing port.

500 samples (spec TASK-GZ-001 requires >=500 frames), each = one synthetic
textured frame + a random head rotation + two eye centers. The ORIGINAL
pipeline (cv2.warpPerspective -> BGR2GRAY -> equalizeHist -> 15-model torch
ensemble) produces:
  - the normalized 60x36 eye image per sample  -> ref_eyes.bin
  - the raw gaze angles (pitch, yaw) per eye   -> ref_angles.json
  - the camera-frame gaze unit vector per eye  -> ref_gazes.json

Synthetic frames are deliberate: the spike criterion is TS-vs-Python
EQUIVALENCE (MAE delta < 1 deg), not realism. Deterministic seed, so the
committed binaries can be re-verified byte-for-byte.
"""
import hashlib
import json
import sys
from pathlib import Path

import cv2
import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))
from gzlib import load_models, predict, normalize_eye, pose_to_angles, angles_to_vector

ROOT = Path(__file__).resolve().parent.parent
PARITY = ROOT / "parity"
N = 500
SEED = 20261209
W, H = 480, 360


def make_frames():
    """Three deterministic 480x360 BGR frames with different texture regimes:
    smooth gradient + soft blobs / hard checkerboard / white noise + gradient."""
    xx, yy = np.meshgrid(np.arange(W), np.arange(H))
    grad = (xx * 255.0 / (W - 1) * 0.5 + yy * 255.0 / (H - 1) * 0.5)
    blobs = np.sin(xx / 23.0) * np.sin(yy / 17.0) * 60 + 128
    frame0 = np.stack([(grad + blobs).clip(0, 255).astype(np.uint8),
                       blobs.astype(np.uint8),
                       grad.clip(0, 255).astype(np.uint8)], axis=2)
    checker = (((xx // 8) + (yy // 8)) % 2 * 255).astype(np.uint8)
    frame1 = np.stack([checker, 255 - checker, checker], axis=2)
    noise = np.random.default_rng(1).integers(0, 256, size=(H, W), dtype=np.uint8)
    frame2 = np.stack([noise,
                       ((noise.astype(int) + grad) // 2).clip(0, 255).astype(np.uint8),
                       grad.clip(0, 255).astype(np.uint8)], axis=2)
    return [frame0, frame1, frame2]


def main():
    PARITY.mkdir(exist_ok=True)
    models, config = load_models(ROOT / "models")
    frames = make_frames()

    rng = np.random.default_rng(SEED)
    k = np.array([[520.0, 0, W / 2.0], [0, 520.0, H / 2.0], [0, 0, 1.0]])

    eyes, heads, rotations, rows = [], [], [], []
    for i in range(N):
        image = frames[i % 3]
        rot = cv2.Rodrigues(rng.uniform(-0.35, 0.35, 3))[0].astype(np.float64)
        # eye centers in camera coords, projected well inside the frame
        centers = []
        for _ in range(2):
            cx, cy, z = rng.uniform(70, W - 70), rng.uniform(50, H - 50), rng.uniform(420, 720)
            centers.append(np.array([(cx - W / 2) * z / 520.0, (cy - H / 2) * z / 520.0, z]))
        for name, center in (("right", centers[0]), ("left", centers[1])):
            eye_img, rot_n = normalize_eye(image, k, rot, center)
            head = pose_to_angles(cv2.Rodrigues(rot_n @ rot)[0].reshape(3))
            if name == "left":  # the models only know mirrored left eyes
                eye_img = eye_img[:, ::-1]
                head = head * np.array([1, -1])
            eyes.append(np.ascontiguousarray(eye_img))
            heads.append(head)
            rotations.append(rot_n)
        rows.append({"img": i % 3,
                     "k": k.reshape(-1).tolist(),
                     "r": rot.reshape(-1).tolist(),
                     "cr": centers[0].tolist(),
                     "cl": centers[1].tolist()})

    eyes = np.stack(eyes)        # (2N, 36, 60) uint8 - [sample i: right, left]
    heads = np.stack(heads)      # (2N, 2) float64
    angles = predict(models, eyes, heads)  # (2N, 2) pitch, yaw

    gazes = []
    for idx, (rot_n, raw) in enumerate(zip(rotations, angles)):
        corrected = raw.copy()
        if idx % 2 == 1:  # left eye: undo the mirrored-yaw convention (GazeMap estimate_gaze)
            corrected[1] = -corrected[1]
        gaze = rot_n.T @ angles_to_vector(corrected[0], corrected[1])
        gazes.append((gaze / np.linalg.norm(gaze)).tolist())

    frames_bin = (PARITY / "frames.bin")
    frames_bin.write_bytes(np.stack(frames).astype(np.uint8).tobytes())
    ref_eyes = (PARITY / "ref_eyes.bin")
    ref_eyes.write_bytes(eyes.astype(np.uint8).tobytes())
    (PARITY / "params.json").write_text(json.dumps(rows), encoding="utf-8")
    (PARITY / "ref_angles.json").write_text(json.dumps(angles.reshape(N, 2, 2).tolist()), encoding="utf-8")
    (PARITY / "ref_gazes.json").write_text(json.dumps(np.array(gazes).reshape(N, 2, 3).tolist()), encoding="utf-8")
    (PARITY / "meta.json").write_text(json.dumps({
        "n": N, "seed": SEED, "frames": [W, H, 3, len(frames)],
        "eye": [36, 60], "focal_norm": 960.0, "distance_norm": 600.0,
        "network": f"{config['conv1']}/{config['conv2']}/{config['hidden']}, head_pose={config['head_pose']}",
        "sha256": {p.name: hashlib.sha256(p.read_bytes()).hexdigest()[:16]
                   for p in (frames_bin, ref_eyes)},
        "conventions": "params r/k row-major; eye order per sample: right, left (left pre-mirrored, head yaw negated); angles = pitch,yaw",
    }, indent=1), encoding="utf-8")
    print(f"parity dataset written: {N} samples x 2 eyes; "
          f"frames={frames_bin.stat().st_size / 1e6:.1f}MB ref_eyes={ref_eyes.stat().st_size / 1e6:.1f}MB")


if __name__ == "__main__":
    main()
