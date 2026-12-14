"""GZ-001 step 1: export the 15 GazeMap fold models as ONE averaged-ensemble
ONNX graph (the extension will run exactly this file via onnxruntime-web).

Output: tools/gaze-spike/models/gazemap_ensemble.onnx (~100 MB, gitignored -
regenerate with `npm run gaze:export` after fetching the fold weights, see
README.md). The TS parity runner validates the export against direct torch
inference, so a broken graph cannot pass unnoticed.
"""
import hashlib
import sys
from pathlib import Path

import torch
import torch.nn as nn

sys.path.insert(0, str(Path(__file__).resolve().parent))
from gzlib import load_models

MODELS = Path(__file__).resolve().parent.parent / "models"


class Ensemble(nn.Module):
    """All 15 leave-one-person-out folds, averaged (exactly GazeMap predict())."""

    def __init__(self, models):
        super().__init__()
        self.models = nn.ModuleList(models)

    def forward(self, x, head):
        return torch.stack([m(x, head) for m in self.models]).mean(dim=0)


def main():
    models, config = load_models(MODELS)
    ensemble = Ensemble(models).eval()
    x = torch.zeros(1, 1, 36, 60)
    h = torch.zeros(1, 2)
    out_path = MODELS / "gazemap_ensemble.onnx"
    try:
        torch.onnx.export(
            ensemble, (x, h), str(out_path),
            input_names=["eye_images", "head_angles"],
            output_names=["gaze_angles"],
            dynamic_axes={"eye_images": {0: "n"}, "head_angles": {0: "n"}, "gaze_angles": {0: "n"}},
            opset_version=17, dynamo=False,
        )
    except TypeError:
        # newer torch defaults to the dynamo exporter; retry legacy-free
        torch.onnx.export(
            ensemble, (x, h), str(out_path),
            input_names=["eye_images", "head_angles"],
            output_names=["gaze_angles"],
            dynamic_axes={"eye_images": {0: "n"}, "head_angles": {0: "n"}, "gaze_angles": {0: "n"}},
            opset_version=17,
        )
    data = out_path.read_bytes()
    print(f"exported {out_path.name}: {len(data) / 1e6:.1f} MB, "
          f"sha256={hashlib.sha256(data).hexdigest()[:16]}…")


if __name__ == "__main__":
    main()
