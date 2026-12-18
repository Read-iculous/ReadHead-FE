/**
 * DIAG 4v2 — tab nền có document.hidden=true trong chromium này không?
 * HOÀN TOÀN KHÔNG CDP (diag4 v1 nghi bị nhiễm: connectOverCDP của Playwright
 * attach mọi page → pin visible). 2 URL trên command line — cùng 1 window,
 * tab CUỐI active, tab ĐẦU nền. Mỗi tab beacon document.hidden về server mỗi
 * giây với tag riêng → so sánh trực tiếp.
 *
 * Log: %TEMP%\opencode\batchF-diag4v2.log
 */
import { chromium } from "playwright";
import { createServer } from "node:http";
import { cpSync, existsSync, mkdtempSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawn } from "node:child_process";

const SITE_PORT = 8803;
const EXT_ID = "ephbmdbeeojcakflcclkghdgoabmkfga";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const readings = new Map(); // tag -> array
const t0 = Date.now();
const site = createServer((req, res) => {
  console.log(`[http] ${req.method} ${req.url}`);
  const u = new URL(req.url, "http://x");
  const tag = u.pathname === "/bg" ? "bg" : u.pathname === "/fg" ? "fg" : (u.searchParams.get("tag") ?? "?");
  if (u.pathname === "/vis") {
    const h = u.searchParams.get("h");
    if (!readings.has(tag)) readings.set(tag, []);
    readings.get(tag).push({ at: Date.now(), hidden: h });
    console.log(`[t+${((Date.now() - t0) / 1000).toFixed(0)}s] tab ${tag}: hidden=${h}`);
  }
  res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
  res.end(`<!doctype html><html><body><p>diag4v2 beacon tab ${tag}</p><script>
    setInterval(function () {
      try { fetch("/vis?tag=" + ${JSON.stringify(tag)} + "&h=" + document.hidden); } catch (e) {}
    }, 1000);
  </script></body></html>`);
});
site.listen(SITE_PORT, "127.0.0.1");

let chromeProc = null;
try {
  const tmp = tmpdir();
  const candidates = readdirSync(tmp)
    .filter((d) => d.startsWith("rh-batchF") || d.startsWith("rh-diagF"))
    .map((d) => join(tmp, d))
    .filter((p) => existsSync(join(p, "Default", "Local Extension Settings", EXT_ID)));
  const srcProfile = candidates[candidates.length - 1];
  const profile = mkdtempSync(join(tmp, "rh-diag4v2-"));
  cpSync(srcProfile, profile, { recursive: true });

  const exe = chromium.executablePath();
  const base = `http://127.0.0.1:${SITE_PORT}`;
  console.log("[setup] spawn chrome — 2 URL: bg (nền) + fg (active)");
  chromeProc = spawn(String(exe), [
    `--user-data-dir=${profile}`,
    "--window-size=1200,800",
    "--no-first-run",
    "--no-default-browser-check",
    "--disable-session-crashed-bubble",
    `${base}/bg`,
    `${base}/fg`,
  ], { detached: false, stdio: "ignore" });
  console.log(`[setup] chrome pid=${chromeProc.pid}`);
  chromeProc.on("error", (e) => console.log(`[chrome-err] ${e}`));
  chromeProc.on("exit", (code) => console.log(`[chrome-exit] code=${code}`));
  const t0b = Date.now();
  const t0 = t0b;

  // đợi 15s — bg tab phải báo hidden=true ngay từ đầu (không active)
  await sleep(15000);
  const bg = readings.get("bg") ?? [];
  const fg = readings.get("fg") ?? [];
  const bgHidden = bg.filter((r) => r.hidden === "true").length;
  const fgHidden = fg.filter((r) => r.hidden === "true").length;
  console.log(`\n[bg] ${bg.length} readings — hidden=true: ${bgHidden}`);
  console.log(`[fg] ${fg.length} readings — hidden=true: ${fgHidden}`);
  console.log(`\nKẾT LUẬN: ${bg.length > 0 && bgHidden === bg.length && fgHidden === 0
    ? "tab NỀN hidden=true NATIVE (không CDP) → visibility semantics ĐÚNG → run18 POST-lúc-ẩn là hành vi extension thật → nghi BUG sản phẩm: chip fire khi tab ẩn — phải điều tra DwellTracker doc.hidden wiring"
    : bg.length === 0
      ? "bg tab không beacon (không load?) — kiểm tra lại"
      : "tab nền KHÔNG hidden trong chromium build này → switch-tab không sinh document.hidden → C8 là harness limitation (đo bằng window thật ngoài automation)"}`);

  if (chromeProc.pid) spawn("taskkill", ["/PID", String(chromeProc.pid), "/T", "/F"], { stdio: "ignore" });
  site.close();
} catch (e) {
  console.error("FATAL:", e);
  if (chromeProc?.pid) spawn("taskkill", ["/PID", String(chromeProc.pid), "/T", "/F"], { stdio: "ignore" });
  site.close();
  process.exitCode = 1;
}
