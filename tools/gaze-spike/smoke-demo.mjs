/**
 * Playwright smoke check for the GZ-001/002 demo page. Spawns the real
 * server.mjs (routes: esbuild lib, ort vendor, ONNX model, parity data) on an
 * ephemeral port and verifies, in real Chromium:
 *   1. MediaPipe FaceLandmarker loads from CDN (badge → "sẵn sàng")
 *   2. the 109 MB ensemble ONNX loads + onnxruntime-web session initializes
 *   3. the in-browser parity SELF-TEST passes (MAE < 1° vs committed refs)
 *   4. a fake-webcam camera loop runs without page errors
 * The fake device shows no face, so face tracking itself is manual testing.
 *
 * One-off (not part of the CI verify chain): needs the ONNX model
 * (npm run gaze:export) and internet access for the MediaPipe CDN.
 */
import { chromium } from "@playwright/test";
import { spawn } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = dirname(fileURLToPath(import.meta.url));
const server = spawn(process.execPath, [join(root, "server.mjs")], {
  env: { ...process.env, GAZE_DEMO_PORT: "0" },
  stdio: ["ignore", "pipe", "pipe"],
});
const portUrl = await new Promise((resolve, reject) => {
  let buffer = "";
  server.stdout.on("data", (chunk) => {
    buffer += chunk;
    const match = buffer.match(/http:\/\/localhost:(\d+)/);
    if (match) resolve(`http://localhost:${match[1]}`);
  });
  server.on("exit", () => reject(new Error("server exited early:\n" + buffer)));
  setTimeout(() => reject(new Error("server did not report a port:\n" + buffer)), 15000);
});
console.log("demo server:", portUrl);

const browser = await chromium.launch({
  args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"],
});
let failures = 0;
try {
  const page = await browser.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(portUrl + "/");

  // 1. MediaPipe + lib ready
  await page.waitForFunction(
    () => document.getElementById("status")?.textContent?.includes("sẵn sàng"),
    null,
    { timeout: 120000 },
  );
  console.log("1. MediaPipe + parity lib ready");

  // 2 + 3. load the real ONNX ensemble and run the browser parity self-test
  await page.click("#mode-model");
  await page.click("#btn-model");
  await page.waitForFunction(
    () => document.getElementById("btn-model")?.textContent?.includes("sẵn sàng"),
    null,
    { timeout: 300000 },
  );
  console.log("2. ONNX ensemble loaded + onnxruntime-web session ready");
  await page.click("#btn-selftest");
  const verdict = await page
    .waitForFunction(
      () => {
        const box = document.getElementById("selftest");
        return box?.className === "pass" || box?.className === "fail" ? box.className + "|" + box.textContent : null;
      },
      null,
      { timeout: 120000 },
    )
    .then((handle) => handle.jsonValue());
  console.log("3. self-test:", verdict);
  if (!verdict.startsWith("pass")) failures++;

  // 4. camera loop with a fake device (no face — loop + FPS only)
  await page.click("#mode-heuristic");
  await page.click("#btn-start");
  await page.waitForFunction(() => document.getElementById("st-fps")?.textContent !== "—", null, { timeout: 30000 });
  const fps = await page.evaluate(() => document.getElementById("st-fps")?.textContent);
  console.log("4. camera loop running,", fps, "fps");

  const realErrors = errors.filter((e) => !e.includes("XNNPACK"));
  if (realErrors.length) {
    failures++;
    console.log("page errors:", realErrors);
  }
  console.log(failures === 0 ? "GZ-001/002 demo smoke: PASS" : "GZ-001/002 demo smoke: FAIL");
} finally {
  await browser.close();
  server.kill();
}
process.exit(failures === 0 ? 0 : 1);
