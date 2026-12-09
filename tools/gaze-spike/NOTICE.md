# NOTICE — third-party components in the GZ-001 gaze spike

## GazeMap (pipeline + trained weights)

- Source: https://github.com/fammad/GazeMap by Fuad Mammadov
- **Code** (`python/gzlib.py` is a partial copy; `lib/gaze-normalize.ts` is a
  TS port of `gaze_demo.py`/`gaze_model.py` math): **Apache-2.0**.
  This NOTICE file must be preserved with any redistribution of the ported
  code (extension build included, per ADR-18).
- **Trained models** (`models/lopo_p*.pt` → `gazemap_ensemble.onnx`,
  downloaded from the GazeMap GitHub release): **CC BY-NC-SA 4.0
  (non-commercial)** — inherited from the MPIIGaze dataset license.
  The ONNX export inherits this restriction. ReadHead must remain
  non-commercial OR replace the weights (self-trained / licensed) before
  any commercial distribution.

## MPIIGaze dataset (training data of the weights)

- Zhang, Sugano, Fritz, Bulling — "Appearance-Based Gaze Estimation in the
  Wild" (CVPR 2015 / TPAMI, arXiv:1711.09017). License: research-only,
  non-commercial.
