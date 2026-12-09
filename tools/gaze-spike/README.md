# GZ-001 — Gaze feasibility spike (ADR-18)

Client-side webcam gaze tracking for ReadHead. **GO criterion
(TASK-GZ-001): the TS preprocessing port + ONNX ensemble must match the
original Python pipeline within MAE < 1 degree over >= 500 samples.**

## Layout

| Path | Purpose |
|---|---|
| `index.html`, `server.mjs` | manual-test demo, 2 chế độ: iris-heuristic + **model CNN thật** (ONNX ensemble trong browser qua onnxruntime-web, nút self-test parity ngay trên trang) — `npm run gaze:demo` → http://localhost:5179 |
| `python/gzlib.py` | faithful copy of the GazeMap math (cv2 warp/gray/equalize/Rodrigues + GazeNet) — the parity ground truth |
| `python/export_onnx.py` | 15 fold models → one averaged-ensemble ONNX (`models/gazemap_ensemble.onnx`, ~100 MB, gitignored) |
| `python/gen_parity_data.py` | deterministic 500-sample dataset + Python reference outputs (`parity/`, committed) |
| `lib/gaze-normalize.ts` | **the deliverable**: dependency-free TS port of the full normalization + gaze pipeline (runs on Node 24 directly, portable to the extension / onnxruntime-web) |
| `parity/run-parity.ts` | parity harness — TS preprocessing vs Python eyes, TS+ONNX gaze vs torch refs → `parity/result.json` |
| `smoke-demo.mjs` | Playwright check: MediaPipe ready → ONNX load → **in-browser parity self-test PASS** → fake-webcam loop, zero page errors |

## One-time setup

```powershell
# 1. Python env (torch CPU + opencv) — ~5 min
python -m venv tools/gaze-spike/.venv
tools/gaze-spike/.venv/Scripts/pip install numpy opencv-python-headless
tools/gaze-spike/.venv/Scripts/pip install torch --index-url https://download.pytorch.org/whl/cpu

# 2. GazeMap fold weights (~101 MB, CC BY-NC-SA — see NOTICE.md)
#    from https://github.com/fammad/GazeMap/releases → gazemap_models.zip
Expand-Archive gazemap_models.zip -DestinationPath tools/gaze-spike/models
#    plus the final config:
#    https://raw.githubusercontent.com/fammad/GazeMap/main/results/final/config.json
#    → tools/gaze-spike/models/config.json
```

## Run the spike

```powershell
npm run gaze:export        # torch → ONNX ensemble (prints sha256)
npm run gaze:parity-data   # build dataset + Python ground truth (deterministic seed)
npm run gaze:parity        # TS + onnxruntime-web vs Python → verdict GO / NO-GO
```

`parity/result.json` holds the measured MAEs, timing and verdict.

## Run the demo (GZ-002 hand-testing)

```powershell
npm run gaze:demo           # http://localhost:5179 (needs `gaze:export` once for the model)
node tools/gaze-spike/smoke-demo.mjs   # Playwright smoke: load + self-test + fake webcam
```

Demo flow: chọn **Model CNN thật** → tải model (109MB, 1 lần/lần mở trang) →
bật camera → **Self-test parity** phải hiện PASS (MAE < 1° so với ref Python,
đo ngay trong browser trên 20 mẫu committed). Trong chế độ model:

- Head pose lấy từ MediaPipe `facialTransformationMatrixes` (thay solvePnP của
  MPIIGaze — thay thế này chính là điều GZ-002 cần kiểm chứng bằng tay).
- Tâm mắt 3D từ canonical eye-corner landmarks (33/133/362/263) transform qua
  matrix, scale mm theo khoảng 90mm giữa 2 khoé ngoài.
- Chỉnh FOV/khoảng cách/gain, nút "Căn giữa" đặt điểm nhìn hiện tại = tâm,
  2 toggle lật X/Y cho nhanh nếu convention gaze bị ngược (ghi lại kết quả).
- Điểm xanh = giao điểm gaze với mặt phẳng màn hình ước tính.

## Status

**GZ-001 spike: GO (2026-12-09).** TS port + ONNX ensemble vs Python pipeline:
gaze-angle MAE **0.184°**, gaze-vector MAE **0.147°** (gate ≤ 1.0°) over 500
samples × 2 eyes, backend `onnxruntime-web` WASM. Full numbers in
`parity/result.json`; decision recorded in ADR-18
(`.docs/architecture/decisions.md`).

**GZ-002 demo step: done (2026-12-09).** The real CNN model now runs in the
demo page — same parity-validated `lib/gaze-normalize.ts` served as a browser
module, `onnxruntime-web` WASM session, head pose from MediaPipe
`facialTransformationMatrixes`, eye centers from canonical landmarks. The
in-browser **self-test parity passes: MAE 0.1675°** over 20 committed samples
(`smoke-demo.mjs` verifies the whole flow headlessly). What remains for
GZ-002: the offscreen-document engine + GAZE_SAMPLE/STATE state machine, and
human hand-testing of accuracy under real conditions (light, glasses,
posture).

## Spike checklist (what GZ-001 proved)
- ONNX export parity: exact (0.0000° on Python reference eyes)
- cv2.warpPerspective replication: 1/32 sub-pixel lattice + round-half-even,
  fixed-point /1024 descale (+512), per-channel color interpolation before
  gray conversion, constant-border neighbor substitution
- cv2.equalizeHist replication: textbook formula with cdf_min
  `lut[v] = (cdf(v) − cdf(i0))·255/(total − cdf(i0))`, i0 = first non-zero bin
- Head-pose convention: column-0 usage + rotvec/matrix equivalence verified
- Left-eye mirrored-yaw convention handled in model input AND gaze correction
