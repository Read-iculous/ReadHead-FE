"""Shared helpers for the GZ-001 parity spike.

The Python side of the harness must BE the original pipeline, so the math
below is a faithful copy of GazeMap (https://github.com/fammad/GazeMap,
Apache-2.0): cv2.warpPerspective, cv2.cvtColor BGR2GRAY, cv2.equalizeHist,
cv2.Rodrigues and float32 torch inference. Only scipy is dropped:
pose_to_angles uses cv2.Rodrigues (identical rotvec convention).

License: code Apache-2.0; the trained fold models are CC BY-NC-SA 4.0
(non-commercial) - see NOTICE.md.
"""
import json
from pathlib import Path

import cv2
import numpy as np
import torch
import torch.nn as nn

FOCAL_NORM = 960.0
DISTANCE_NORM = 600.0
EYE_SIZE = (60, 36)  # width, height


# ---------- network (copy of GazeMap gaze_model.GazeNet) ----------

class GazeNet(nn.Module):
    """Two conv layers + two fully connected layers (MPIIGaze-style)."""

    def __init__(self, conv1=8, conv2=16, hidden=16, use_head_pose=False):
        super().__init__()
        self.use_head_pose = use_head_pose
        self.conv1 = nn.Conv2d(1, conv1, kernel_size=5)
        self.conv2 = nn.Conv2d(conv1, conv2, kernel_size=5)
        self.pool = nn.MaxPool2d(kernel_size=2)
        self.fc1 = nn.Linear(conv2 * 6 * 12, hidden)
        self.fc2 = nn.Linear(hidden + (2 if use_head_pose else 0), 2)

    def forward(self, x, head_pose=None):
        x = self.pool(torch.relu(self.conv1(x)))
        x = self.pool(torch.relu(self.conv2(x)))
        x = x.flatten(start_dim=1)
        x = torch.relu(self.fc1(x))
        if self.use_head_pose:
            x = torch.cat([x, head_pose], dim=1)
        return self.fc2(x)


# ---------- models ----------

def load_models(model_dir):
    model_dir = Path(model_dir)
    config = json.loads((model_dir / "config.json").read_text(encoding="utf-8"))
    models = []
    for path in sorted(model_dir.glob("lopo_p*.pt")):
        model = GazeNet(config["conv1"], config["conv2"], config["hidden"], config["head_pose"])
        model.load_state_dict(torch.load(path, map_location="cpu"))
        model.eval()
        models.append(model)
    if not models:
        raise FileNotFoundError(f"no lopo_p*.pt in {model_dir}")
    return models, config


def predict(models, eye_images, head_angles):
    """eye_images: uint8 (N, 36, 60); head_angles: float (N, 2). -> (N, 2) pitch, yaw."""
    x = torch.from_numpy(eye_images).float().div(255.0).unsqueeze(1)
    h = torch.from_numpy(head_angles.astype(np.float32))
    with torch.no_grad():
        outputs = torch.stack([m(x, h) for m in models])
    return outputs.mean(dim=0).numpy()


# ---------- angle conventions (copies) ----------

def pose_to_angles(pose):
    """pose: rotation vector -> (pitch, yaw) from the matrix's forward column."""
    rotation = cv2.Rodrigues(np.asarray(pose, dtype=np.float64).reshape(1, 3))[0]
    forward = rotation[:, 2]
    pitch = np.arcsin(np.clip(forward[1], -1.0, 1.0))
    yaw = np.arctan2(forward[0], forward[2])
    return np.array([pitch, yaw])


def angles_to_vector(pitch, yaw):
    """Same convention as GazeMap metrics.py / training labels."""
    return np.array([-np.cos(pitch) * np.sin(yaw),
                     -np.sin(pitch),
                     -np.cos(pitch) * np.cos(yaw)])


# ---------- geometry (copies of gaze_demo.py) ----------

def normalize_eye(image_bgr, camera_matrix, head_rotation, center):
    """Warp one eye into the normalized camera. Returns (60x36 uint8, R)."""
    distance = np.linalg.norm(center)
    forward = center / distance
    down = np.cross(forward, head_rotation[:, 0])
    down /= np.linalg.norm(down)
    right = np.cross(down, forward)
    right /= np.linalg.norm(right)
    rot = np.stack([right, down, forward])

    scale = np.diag([1.0, 1.0, DISTANCE_NORM / distance])
    camera_norm = np.array([[FOCAL_NORM, 0, EYE_SIZE[0] / 2],
                            [0, FOCAL_NORM, EYE_SIZE[1] / 2],
                            [0, 0, 1.0]])
    warp = camera_norm @ scale @ rot @ np.linalg.inv(camera_matrix)

    warped = cv2.warpPerspective(image_bgr, warp, EYE_SIZE)
    grey = cv2.cvtColor(warped, cv2.COLOR_BGR2GRAY)
    return cv2.equalizeHist(grey), rot
