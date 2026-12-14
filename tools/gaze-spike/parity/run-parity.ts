/**
 * GZ-001 step 3: the parity harness (the go/no-go criterion).
 *
 * Runs the TS port (lib/gaze-normalize.ts) over the 500-sample dataset that
 * gen_parity_data.py produced with the ORIGINAL Python/cv2/torch pipeline,
 * then reports:
 *   1. preprocessing parity  — TS-normalized 36x60 eyes vs ref_eyes.bin (uint8 MAE / max)
 *   2. end-to-end parity     — TS + ONNX-ensemble gaze angles vs torch refs (MAE, degrees)
 *   3. gaze-vector parity    — angular difference of camera-frame unit vectors (degrees)
 *
 * GO criterion (TASK-GZ-001): end-to-end gaze MAE delta < 1 deg.
 *
 * Run: npm run gaze:parity   (Node >= 24 runs TS directly; inference via
 * onnxruntime-web WASM with an onnxruntime-node fallback)
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { pathToFileURL, fileURLToPath } from "node:url";

import {
  anglesToVector,
  EYE_HEIGHT,
  EYE_WIDTH,
  normalizeEye,
  type BgrImage,
  type Mat3,
  type Vec3,
} from "../lib/gaze-normalize.ts";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const PARITY = join(ROOT, "tools", "gaze-spike", "parity");
const MODEL = join(ROOT, "tools", "gaze-spike", "models", "gazemap_ensemble.onnx");
const N = 500;
const FRAME_W = 480;
const FRAME_H = 360;

const DEG = 180 / Math.PI;

interface Row { img: number; k: number[]; r: number[]; cr: number[]; cl: number[] }

async function createSession(): Promise<{ run: (eyes: Float32Array, heads: Float32Array) => Promise<Float32Array>; backend: string }> {
  const feeds = (ort: typeof import("onnxruntime-web"), eyes: Float32Array, heads: Float32Array) => ({
    eye_images: new ort.Tensor("float32", eyes, [2 * N, 1, EYE_HEIGHT, EYE_WIDTH]),
    head_angles: new ort.Tensor("float32", heads, [2 * N, 2]),
  });
  try {
    const ort = await import("onnxruntime-web");
    ort.env.wasm.wasmPaths = pathToFileURL(join(ROOT, "node_modules", "onnxruntime-web", "dist") + "/").href;
    ort.env.wasm.numThreads = 1; // determinism + no COOP requirements in Node
    const session = await ort.InferenceSession.create(MODEL, { executionProviders: ["wasm"] });
    return {
      backend: "onnxruntime-web (wasm)",
      async run(eyes, heads) {
        const results = await session.run(feeds(ort, eyes, heads));
        return results.gaze_angles.data as Float32Array;
      },
    };
  } catch (webError) {
    const ort = await import("onnxruntime-node");
    const session = await ort.InferenceSession.create(MODEL);
    return {
      backend: `onnxruntime-node (fallback: ${String(webError).slice(0, 80)})`,
      async run(eyes, heads) {
        const results = await session.run(feeds(ort as unknown as typeof import("onnxruntime-web"), eyes, heads));
        return results.gaze_angles.data as Float32Array;
      },
    };
  }
}

function mainFrame(rows: Row[], index: number): BgrImage {
  const all = readFileSync(join(PARITY, "frames.bin"));
  const stride = FRAME_W * FRAME_H * 3;
  const data = all.subarray(rows[index].img * stride, (rows[index].img + 1) * stride);
  return { data, width: FRAME_W, height: FRAME_H };
}

async function main(): Promise<void> {
  if (!existsSync(MODEL)) {
    throw new Error("models/gazemap_ensemble.onnx missing — run `npm run gaze:export` first (README.md)");
  }
  const rows: Row[] = JSON.parse(readFileSync(join(PARITY, "params.json"), "utf-8"));
  const refEyes = readFileSync(join(PARITY, "ref_eyes.bin"));
  const refAngles: number[][][] = JSON.parse(readFileSync(join(PARITY, "ref_angles.json"), "utf-8"));
  const refGazes: number[][][] = JSON.parse(readFileSync(join(PARITY, "ref_gazes.json"), "utf-8"));
  if (rows.length !== N) throw new Error(`expected ${N} samples, got ${rows.length}`);

  // ---- phase 1: TS preprocessing for every sample/eye ----
  const eyes = new Uint8Array(2 * N * EYE_HEIGHT * EYE_WIDTH);
  const heads = new Float32Array(2 * N * 2);
  const rots: Mat3[] = [];
  let eyeSum = 0;
  let eyeMax = 0;
  const t0 = performance.now();
  for (let i = 0; i < N; i++) {
    const row = rows[i];
    const frame = mainFrame(rows, i);
    const k = row.k as unknown as Mat3;
    const r = row.r as unknown as Mat3;
    const centers: Vec3[] = [row.cr as unknown as Vec3, row.cl as unknown as Vec3];
    // inference is batched after preprocessing, so normalize each eye directly
    // (estimateGazePair wraps exactly this + the ONNX call for single frames)
    for (let e = 0; e < 2; e++) {
      const name = e === 0 ? "right" : "left";
      const normalized = normalizeEye(frame, k, r, centers[e]);
      let eye = normalized.eye;
      let head: [number, number] = [
        ...angleFromRot(normalized.rot, r),
      ];
      if (name === "left") {
        eye = mirror(eye);
        head = [head[0], -head[1]];
      }
      eyes.set(eye, (i * 2 + e) * EYE_HEIGHT * EYE_WIDTH);
      heads[(i * 2 + e) * 2] = head[0];
      heads[(i * 2 + e) * 2 + 1] = head[1];
      rots.push(normalized.rot);
      // preprocessing parity
      const ref = refEyes.subarray((i * 2 + e) * EYE_HEIGHT * EYE_WIDTH, (i * 2 + e + 1) * EYE_HEIGHT * EYE_WIDTH);
      let sum = 0;
      let max = 0;
      for (let px = 0; px < eye.length; px++) {
        const d = Math.abs(eye[px] - ref[px]);
        sum += d;
        if (d > max) max = d;
      }
      eyeSum += sum;
      if (max > eyeMax) eyeMax = max;
    }
  }
  const preprocessMs = performance.now() - t0;
  const eyeMae = eyeSum / (2 * N * EYE_HEIGHT * EYE_WIDTH);

  // ---- phase 2: ONNX ensemble over all 1000 eyes ----
  // the /255 normalization happened OUTSIDE the graph in GazeMap predict(),
  // so the ONNX inputs are already-scaled floats (phase 1 keeps uint8 for the
  // pixel-level comparison above)
  const eyesFloat = new Float32Array(eyes.length);
  for (let i = 0; i < eyes.length; i++) eyesFloat[i] = eyes[i] / 255;
  const { run, backend } = await createSession();
  const t1 = performance.now();
  const out = await run(eyesFloat, heads);
  const inferMs = performance.now() - t1;

  // ---- phase 3: end-to-end comparison ----
  let angleSum = 0;
  let gazeSum = 0;
  for (let i = 0; i < N; i++) {
    for (let e = 0; e < 2; e++) {
      const idx = i * 2 + e;
      // compare the RAW model output — refAngles stores the same mirrored-yaw
      // convention for left eyes (GazeMap applies the sign correction later)
      const rawPitch = out[idx * 2];
      const rawYaw = out[idx * 2 + 1];
      angleSum += Math.abs(rawPitch - refAngles[i][e][0]) + Math.abs(rawYaw - refAngles[i][e][1]);

      // gaze vector uses the sign-corrected angles (GazeMap estimate_gaze)
      const correctedYaw = e === 1 ? -rawYaw : rawYaw;
      const rot = rots[idx];
      const vector = anglesToVector(rawPitch, correctedYaw);
      const gaze = normalize3([
        rot[0] * vector[0] + rot[3] * vector[1] + rot[6] * vector[2],
        rot[1] * vector[0] + rot[4] * vector[1] + rot[7] * vector[2],
        rot[2] * vector[0] + rot[5] * vector[1] + rot[8] * vector[2],
      ]);
      const ref = refGazes[i][e];
      const dot = clip(gaze[0] * ref[0] + gaze[1] * ref[1] + gaze[2] * ref[2], -1, 1);
      gazeSum += Math.acos(dot);
    }
  }
  const angleMaeDeg = (angleSum / (2 * N)) * DEG;
  const gazeMaeDeg = (gazeSum / (2 * N)) * DEG;
  const verdict = angleMaeDeg < 1.0 ? "GO" : "NO-GO";

  const result = {
    backend,
    samples: N,
    preprocessing: { uint8_mae: eyeMae, uint8_max: eyeMax, ms_per_frame: +(preprocessMs / N).toFixed(3) },
    inference: { ms_per_sample_both_eyes: +(inferMs / N).toFixed(3) },
    end_to_end: { angle_mae_deg: +angleMaeDeg.toFixed(4), gaze_vector_mae_deg: +gazeMaeDeg.toFixed(4) },
    criterion: "TASK-GZ-001: end-to-end gaze MAE delta < 1 deg",
    verdict,
  };
  writeFileSync(join(PARITY, "result.json"), JSON.stringify(result, null, 2) + "\n");
  console.log(JSON.stringify(result, null, 2));
  if (verdict !== "GO") process.exitCode = 1;
}

function angleFromRot(rotN: Mat3, headRotation: Mat3): [number, number] {
  // poseToAngles(matMul3(rotN, headRotation)) inlined to keep imports minimal
  const m = matMul3(rotN, headRotation);
  const forward: Vec3 = [m[2], m[5], m[8]];
  return [Math.asin(clip(forward[1], -1, 1)), Math.atan2(forward[0], forward[2])];
}

function matMul3(a: Mat3, b: Mat3): Mat3 {
  const out = new Array<number>(9).fill(0) as unknown as Mat3;
  for (let r = 0; r < 3; r++)
    for (let c = 0; c < 3; c++) {
      let sum = 0;
      for (let k = 0; k < 3; k++) sum += a[r * 3 + k] * b[k * 3 + c];
      out[r * 3 + c] = sum;
    }
  return out;
}

function normalize3(v: Vec3): Vec3 {
  const n = Math.hypot(v[0], v[1], v[2]);
  return [v[0] / n, v[1] / n, v[2] / n];
}

function mirror(eye: Uint8Array): Uint8Array {
  const out = new Uint8Array(eye.length);
  for (let y = 0; y < EYE_HEIGHT; y++)
    for (let x = 0; x < EYE_WIDTH; x++) out[y * EYE_WIDTH + x] = eye[y * EYE_WIDTH + (EYE_WIDTH - 1 - x)];
  return out;
}

function clip(x: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, x));
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
