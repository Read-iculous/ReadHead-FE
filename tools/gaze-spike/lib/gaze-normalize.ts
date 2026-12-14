/**
 * GZ-001 TS port of the GazeMap eye-normalization pipeline (ADR-18).
 *
 * Source of truth: GazeMap (https://github.com/fammad/GazeMap, Apache-2.0)
 * gaze_demo.py — `normalize_eye`, `eye_centers`, `pose_to_angles`,
 * `angles_to_vector`, `estimate_gaze`, `combined_gaze`. This port is kept
 * math-identical (validated by the parity harness: MAE < 1 deg over 500
 * samples against the Python/cv2 original).
 *
 * Deliberately dependency-free and erasable-TS-only (runs on
 * `node file.ts` and compiles for the extension / onnxruntime-web later).
 *
 * License note: code Apache-2.0; the GazeMap trained weights are
 * CC BY-NC-SA 4.0 (non-commercial) — see NOTICE.md.
 */

export type Vec3 = [number, number, number];
/** Row-major 3x3. */
export type Mat3 = [number, number, number, number, number, number, number, number, number];

export const FOCAL_NORM = 960.0;
export const DISTANCE_NORM = 600.0;
export const EYE_WIDTH = 60;
export const EYE_HEIGHT = 36;

// ---------- small linear algebra ----------

export function matMul3(a: Mat3, b: Mat3): Mat3 {
  const out = new Array<number>(9).fill(0) as unknown as Mat3;
  for (let r = 0; r < 3; r++) {
    for (let c = 0; c < 3; c++) {
      let sum = 0;
      for (let k = 0; k < 3; k++) sum += a[r * 3 + k] * b[k * 3 + c];
      out[r * 3 + c] = sum;
    }
  }
  return out;
}

export function matInv3(m: Mat3): Mat3 {
  const [a, b, c, d, e, f, g, h, i] = m;
  const A = e * i - f * h;
  const B = -(d * i - f * g);
  const C = d * h - e * g;
  const det = a * A + b * B + c * C;
  if (Math.abs(det) < 1e-300) throw new Error("singular 3x3");
  const inv = 1 / det;
  return [
    A * inv, -(b * i - c * h) * inv, (b * f - c * e) * inv,
    B * inv, (a * i - c * g) * inv, -(a * f - c * d) * inv,
    C * inv, -(a * h - b * g) * inv, (a * e - b * d) * inv,
  ];
}

export function matVec3(m: Mat3, v: Vec3): Vec3 {
  return [
    m[0] * v[0] + m[1] * v[1] + m[2] * v[2],
    m[3] * v[0] + m[4] * v[1] + m[5] * v[2],
    m[6] * v[0] + m[7] * v[1] + m[8] * v[2],
  ];
}

export function cross(a: Vec3, b: Vec3): Vec3 {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}

export function normalizeVec(v: Vec3): Vec3 {
  const n = Math.hypot(v[0], v[1], v[2]);
  if (n < 1e-300) throw new Error("zero vector");
  return [v[0] / n, v[1] / n, v[2] / n];
}

// ---------- angle conventions (GazeMap metrics.py) ----------

/** GazeMap pose_to_angles: rotation matrix -> (pitch, yaw) from the forward
 * column. Equivalent to cv2.Rodrigues rotvec -> matrix -> column 2, because
 * Rodrigues is an exact rotvec<->matrix bijection. */
export function poseToAngles(rotation: Mat3): Vec2 {
  const forward: Vec3 = [rotation[2], rotation[5], rotation[8]];
  const pitch = Math.asin(clip(forward[1], -1, 1));
  const yaw = Math.atan2(forward[0], forward[2]);
  return [pitch, yaw];
}

/** GazeMap angles_to_vector (training-label convention). */
export function anglesToVector(pitch: number, yaw: number): Vec3 {
  return [-Math.cos(pitch) * Math.sin(yaw), -Math.sin(pitch), -Math.cos(pitch) * Math.cos(yaw)];
}

export type Vec2 = [number, number];

function clip(x: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, x));
}

// ---------- eye normalization (GazeMap normalize_eye) ----------

/** BGR image, row-major, width*height*3. */
export interface BgrImage {
  data: Uint8Array;
  width: number;
  height: number;
}

export interface NormalizedEye {
  /** uint8 grayscale 36x60, row-major. */
  eye: Uint8Array;
  /** Normalized-camera rotation (rows: right, down, forward). */
  rot: Mat3;
}

/** cv2.warpPerspective equivalent: inverse mapping + bilinear sampling,
 * BORDER_CONSTANT black outside (OpenCV default). */
export function warpPerspectiveBilinear(
  src: BgrImage,
  warp: Mat3,
  outWidth: number,
  outHeight: number,
  channel: (index: number) => number,
): Uint8Array {
  const inv = matInv3(warp);
  const out = new Uint8Array(outWidth * outHeight);
  for (let y = 0; y < outHeight; y++) {
    const rowBase = y * outWidth;
    for (let x = 0; x < outWidth; x++) {
      const denom = inv[6] * x + inv[7] * y + inv[8];
      const u = (inv[0] * x + inv[1] * y + inv[2]) / denom;
      const v = (inv[3] * x + inv[4] * y + inv[5]) / denom;
      if (u < 0 || v < 0 || u > src.width - 1 || v > src.height - 1) continue; // stays 0
      const x0 = Math.floor(u);
      const y0 = Math.floor(v);
      const fx = u - x0;
      const fy = v - y0;
      const x1 = Math.min(x0 + 1, src.width - 1);
      const y1 = Math.min(y0 + 1, src.height - 1);
      const p00 = channel(y0 * src.width + x0);
      const p10 = channel(y0 * src.width + x1);
      const p01 = channel(y1 * src.width + x0);
      const p11 = channel(y1 * src.width + x1);
      const top = p00 + fx * (p10 - p00);
      const bottom = p01 + fx * (p11 - p01);
      out[rowBase + x] = top + fy * (bottom - top);
    }
  }
  return out;
}

/**
 * cv2.equalizeHist — textbook equalization as OpenCV implements it:
 * with i0 = first non-zero histogram bin and cdfMin = cdf(i0),
 *   lut[v] = round((cdf(v) - cdfMin) * 255 / (total - cdfMin)),  v >= i0
 * (verified bin-exact against cv2 5.1 on the parity dataset, including
 * eye crops with out-of-frame zero padding).
 */
export function equalizeHist(gray: Uint8Array): Uint8Array {
  const hist = new Int32Array(256);
  for (let i = 0; i < gray.length; i++) hist[gray[i]]++;
  let first = 0;
  while (first < 256 && hist[first] === 0) first++;
  if (first === 256) return new Uint8Array(gray.length); // empty image
  if (hist[first] === gray.length) {
    const flat = new Uint8Array(gray.length);
    flat.fill(first);
    return flat;
  }
  const cdfMin = hist[first]; // bins below `first` are empty
  const scale = 255 / (gray.length - cdfMin);
  const lut = new Uint8Array(256);
  let cdf = 0;
  for (let level = 0; level < 256; level++) {
    cdf += hist[level];
    lut[level] = level < first ? 0 : Math.round((cdf - cdfMin) * scale);
  }
  const out = new Uint8Array(gray.length);
  for (let i = 0; i < gray.length; i++) out[i] = lut[gray[i]];
  return out;
}

/** OpenCV cv2.COLOR_BGR2GRAY fixed-point weights: Y = round((1868B + 9617G + 4899R)/16384). */
export function bgrToGray(image: BgrImage): Uint8Array {
  const out = new Uint8Array(image.width * image.height);
  for (let i = 0; i < out.length; i++) {
    const b = image.data[i * 3];
    const g = image.data[i * 3 + 1];
    const r = image.data[i * 3 + 2];
    out[i] = (1868 * b + 9617 * g + 4899 * r + 8192) >> 14;
  }
  return out;
}

/**
 * cv2-style bilinear sampler (warpPerspective INTER_LINEAR internals):
 * source coordinates are quantized to OpenCV's 1/32 sub-pixel lattice
 * (INTER_TAB_SIZE = 5 fractional bits, cvRound), weights are fixed-point
 * /1024 with rounding, and out-of-frame NEIGHBORS contribute the constant
 * border value 0 (they are NOT clamped). This is what makes the warp
 * bin-exact against cv2 on the parity dataset.
 */
const INTER_BITS = 5;
const INTER_TAB_SIZE = 1 << INTER_BITS; // 32
const INTER_REP_COEF = 1 << (INTER_BITS * 2); // 1024

/** cvRound: round half to even (saturate_cast<short>(float)). */
function cvRound(x: number): number {
  const floor = Math.floor(x);
  const diff = x - floor;
  if (diff > 0.5) return floor + 1;
  if (diff < 0.5) return floor;
  return floor % 2 === 0 ? floor : floor + 1;
}

function warpGrayCv2(image: BgrImage, warp: Mat3, outWidth: number, outHeight: number): Uint8Array {
  const inv = matInv3(warp);
  const out = new Uint8Array(outWidth * outHeight);
  // cv2 warps the COLOR image (per-channel fixed-point interpolation) and
  // converts BGR->GRAY afterwards — interpolating gray directly double-rounds.
  const warped = new Uint8Array(outWidth * outHeight * 3);
  for (let y = 0; y < outHeight; y++) {
    const rowBase = y * outWidth;
    for (let x = 0; x < outWidth; x++) {
      const denom = inv[6] * x + inv[7] * y + inv[8];
      const u = (inv[0] * x + inv[1] * y + inv[2]) / denom;
      const v = (inv[3] * x + inv[4] * y + inv[5]) / denom;
      // NO center-based bounds check: OpenCV interpolates on the lattice and
      // substitutes border value 0 for out-of-frame NEIGHBORS, so pixels just
      // outside the source frame still get partial content.
      const gx = cvRound(u * INTER_TAB_SIZE);
      const gy = cvRound(v * INTER_TAB_SIZE);
      const x0 = gx >> INTER_BITS;
      const y0 = gy >> INTER_BITS;
      const fx = gx & (INTER_TAB_SIZE - 1);
      const fy = gy & (INTER_TAB_SIZE - 1);
      const wx = INTER_TAB_SIZE - fx;
      const wy = INTER_TAB_SIZE - fy;
      const dst = (rowBase + x) * 3;
      for (let ch = 0; ch < 3; ch++) {
        const sample = (px: number, py: number): number =>
          px < 0 || py < 0 || px > image.width - 1 || py > image.height - 1
            ? 0 // border constant
            : image.data[(py * image.width + px) * 3 + ch];
        const p00 = sample(x0, y0);
        const p10 = sample(x0 + 1, y0);
        const p01 = sample(x0, y0 + 1);
        const p11 = sample(x0 + 1, y0 + 1);
        warped[dst + ch] =
          (p00 * wx * wy + p10 * fx * wy + p01 * wx * fy + p11 * fx * fy + (INTER_REP_COEF >> 1)) >> (INTER_BITS * 2);
      }
      const b = warped[dst];
      const g = warped[dst + 1];
      const r = warped[dst + 2];
      out[rowBase + x] = (1868 * b + 9617 * g + 4899 * r + 8192) >> 14;
    }
  }
  return out;
}

/**
 * Port of GazeMap normalize_eye: warp one eye into the MPIIGaze normalized
 * camera. `center` = eye center in camera coordinates (mm), `rotation` =
 * head rotation from solvePnP/MediaPipe.
 */
export function normalizeEye(image: BgrImage, cameraMatrix: Mat3, rotation: Mat3, center: Vec3): NormalizedEye {
  const distance = Math.hypot(center[0], center[1], center[2]);
  const forward = normalizeVec(center);
  // GazeMap uses head_rotation[:, 0] — COLUMN 0 of the head rotation matrix
  const down = normalizeVec(cross(forward, [rotation[0], rotation[3], rotation[6]]));
  const right = normalizeVec(cross(down, forward));
  const rot: Mat3 = [right[0], right[1], right[2], down[0], down[1], down[2], forward[0], forward[1], forward[2]];

  const s = DISTANCE_NORM / distance;
  // camera_norm @ diag(1,1,s) @ rot @ inv(cameraMatrix)
  const sInv = matInv3(cameraMatrix);
  const a: Mat3 = [
    rot[0] * sInv[0] + rot[1] * sInv[3] + rot[2] * sInv[6],
    rot[0] * sInv[1] + rot[1] * sInv[4] + rot[2] * sInv[7],
    rot[0] * sInv[2] + rot[1] * sInv[5] + rot[2] * sInv[8],
    rot[3] * sInv[0] + rot[4] * sInv[3] + rot[5] * sInv[6],
    rot[3] * sInv[1] + rot[4] * sInv[4] + rot[5] * sInv[7],
    rot[3] * sInv[2] + rot[4] * sInv[5] + rot[5] * sInv[8],
    rot[6] * sInv[0] + rot[7] * sInv[3] + rot[8] * sInv[6],
    rot[6] * sInv[1] + rot[7] * sInv[4] + rot[8] * sInv[7],
    rot[6] * sInv[2] + rot[7] * sInv[5] + rot[8] * sInv[8],
  ];
  const scaled: Mat3 = [a[0], a[1], a[2], a[3], a[4], a[5], a[6] * s, a[7] * s, a[8] * s];
  const cameraNorm: Mat3 = [
    FOCAL_NORM, 0, EYE_WIDTH / 2,
    0, FOCAL_NORM, EYE_HEIGHT / 2,
    0, 0, 1,
  ];
  const warp = matMul3(cameraNorm, scaled);

  const gray = warpGrayCv2(image, warp, EYE_WIDTH, EYE_HEIGHT);
  return { eye: equalizeHist(gray), rot };
}

// ---------- full per-frame estimate (GazeMap estimate_gaze / combined_gaze) ----------

export interface EyeEstimate {
  name: "right" | "left";
  /** raw model output (pitch, yaw), offsets NOT applied */
  raw: Vec2;
  /** camera-frame gaze unit vector (rotation.T @ angles_to_vector) */
  gaze: Vec3;
  rot: Mat3;
}

export interface ModelInputs {
  /** uint8 [2][36][60] — right eye then PRE-MIRRORED left eye. */
  eyes: Uint8Array;
  /** float [2][2] — (pitch, yaw), left yaw pre-negated. */
  heads: Float32Array;
  /** normalized-camera rotations, aligned with [right, left]. */
  rots: [Mat3, Mat3];
}

/**
 * Step 1 of estimate_gaze: normalize both eyes and pack the exact model
 * inputs (mirroring + head-angle conventions included). Split from
 * `estimatesFromAngles` so async runtimes (onnxruntime-web) can await
 * inference between the two steps without duplicating conventions.
 */
export function buildModelInputs(
  image: BgrImage,
  cameraMatrix: Mat3,
  headRotation: Mat3,
  rightCenter: Vec3,
  leftCenter: Vec3,
): ModelInputs {
  const centers: Array<["right" | "left", Vec3]> = [["right", rightCenter], ["left", leftCenter]];
  const eyes = new Uint8Array(2 * EYE_HEIGHT * EYE_WIDTH);
  const heads = new Float32Array(4);
  const rots: Mat3[] = [];

  centers.forEach(([name, center], index) => {
    const normalized = normalizeEye(image, cameraMatrix, headRotation, center);
    let head = poseToAngles(matMul3(normalized.rot, headRotation));
    let eye = normalized.eye;
    if (name === "left") {
      // the models only know mirrored left eyes
      eye = mirrorHorizontal(eye, EYE_WIDTH, EYE_HEIGHT);
      head = [head[0], -head[1]];
    }
    eyes.set(eye, index * EYE_HEIGHT * EYE_WIDTH);
    heads[index * 2] = head[0];
    heads[index * 2 + 1] = head[1];
    rots.push(normalized.rot);
  });

  return { eyes, heads, rots: [rots[0], rots[1]] };
}

/**
 * Step 2 of estimate_gaze: raw ensemble output angles -> per-eye estimates
 * (un-mirrors the left-eye yaw and rotates the gaze vector into camera
 * space). `angles` is the flattened [2][2] model output.
 */
export function estimatesFromAngles(angles: ArrayLike<number>, rots: [Mat3, Mat3]): [EyeEstimate, EyeEstimate] {
  const out = (["right", "left"] as const).map((name, index) => {
    const raw: Vec2 = [angles[index * 2], angles[index * 2 + 1]];
    if (name === "left") raw[1] = -raw[1];
    const vector = anglesToVector(raw[0], raw[1]);
    const rot = rots[index];
    const gaze = normalizeVec([
      rot[0] * vector[0] + rot[3] * vector[1] + rot[6] * vector[2],
      rot[1] * vector[0] + rot[4] * vector[1] + rot[7] * vector[2],
      rot[2] * vector[0] + rot[5] * vector[1] + rot[8] * vector[2],
    ]);
    return { name, raw, gaze, rot };
  });
  return [out[0], out[1]];
}

/**
 * One frame -> both-eye estimates. `infer(eyes, heads)` runs the ONNX
 * ensemble synchronously on the inputs from `buildModelInputs`. For async
 * runtimes call the two steps separately instead. Mirrors GazeMap
 * estimate_gaze exactly.
 */
export function estimateGazePair(
  image: BgrImage,
  cameraMatrix: Mat3,
  headRotation: Mat3,
  rightCenter: Vec3,
  leftCenter: Vec3,
  infer: (eyes: Uint8Array, heads: Float32Array) => ArrayLike<number>,
): [EyeEstimate, EyeEstimate] {
  const { eyes, heads, rots } = buildModelInputs(image, cameraMatrix, headRotation, rightCenter, leftCenter);
  return estimatesFromAngles(infer(eyes, heads), rots);
}

export function mirrorHorizontal(eye: Uint8Array, width: number, height: number): Uint8Array {
  const out = new Uint8Array(eye.length);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      out[y * width + x] = eye[y * width + (width - 1 - x)];
    }
  }
  return out;
}

/** GazeMap combined_gaze: average direction starting between the eyes. */
export function combinedGaze(right: EyeEstimate, left: EyeEstimate, rightCenter: Vec3, leftCenter: Vec3): { center: Vec3; gaze: Vec3 } {
  const center: Vec3 = [
    (rightCenter[0] + leftCenter[0]) / 2,
    (rightCenter[1] + leftCenter[1]) / 2,
    (rightCenter[2] + leftCenter[2]) / 2,
  ];
  const gaze = normalizeVec([
    right.gaze[0] + left.gaze[0],
    right.gaze[1] + left.gaze[1],
    right.gaze[2] + left.gaze[2],
  ]);
  return { center, gaze };
}
