/**
 * One-off smoke check for the GZ-001 demo page: loads it in real Chromium
 * with a FAKE webcam (no real face — verifies CDN load, model init, loop
 * start, and zero page errors). Manual testing is the human's job.
 */
import { chromium } from "@playwright/test";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { dirname, join, extname } from "node:path";
import { fileURLToPath } from "node:url";

const root = dirname(fileURLToPath(import.meta.url));
const server = createServer(async (req, res) => {
  const path = req.url === "/" ? "/index.html" : req.url.split("?")[0];
  try {
    const body = await readFile(join(root, path));
    res.writeHead(200, { "Content-Type": extname(path) === ".html" ? "text/html; charset=utf-8" : "application/octet-stream" });
    res.end(body);
  } catch {
    res.writeHead(404).end();
  }
});
await new Promise((resolve) => server.listen(0, resolve));
const port = server.address().port;

const browser = await chromium.launch({
  args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"],
});
try {
  const page = await browser.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(`http://localhost:${port}/`);
  await page.click("#btn-start");
  // Model from CDN (may take a while on first download) + inference loop.
  const face = await page
    .waitForFunction(() => document.getElementById("st-face").textContent !== "chưa thấy mặt", null, { timeout: 60000 })
    .then(() => "face")
    .catch(() => null);
  if (!face) {
    // Fake device shows no face — still fine if the pipeline reports FPS.
    await page.waitForFunction(() => document.getElementById("st-fps").textContent !== "—", null, { timeout: 30000 });
  }
  const fps = await page.evaluate(() => document.getElementById("st-fps").textContent);
  const badge = await page.evaluate(() => document.getElementById("status").textContent);
  const camera = await page.evaluate(() => Boolean(document.getElementById("cam").srcObject));
  console.log("badge:", badge, "| camera:", camera, "| fps:", fps, "| pageErrors:", errors.length ? errors : "none");
  if (errors.length > 0) process.exit(1);
  console.log("GZ-001 demo smoke: PASS");
} finally {
  await browser.close();
  server.close();
}
