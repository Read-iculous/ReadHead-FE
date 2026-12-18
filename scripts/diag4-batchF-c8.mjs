/**
 * DIAG 4 — tab ẩn có thực sự document.hidden=true trong chromium này không?
 *
 * run18 (part3v3, chrome thủ công, KHÔNG attach page): cover active cùng
 * window (topology verified) mà POST dwell-fire vẫn xảy ra lúc ẩn → tick không
 * thấy doc.hidden. Trước khi kết luận bug sản phẩm, phải loại khả năng
 * chromium-1255 (Playwright build) không fire visibilitychange khi switch tab
 * dưới --remote-debugging-port.
 *
 * Phương pháp SẠCH: page tự fetch('/vis?h=...') mỗi giây về node server —
 * KHÔNG hề CDP-attach tab đó → visibility semantics native tuyệt đối.
 *
 * Log: %TEMP%\opencode\batchF-diag4.log
 */
import { chromium } from "playwright";
import { createServer } from "node:http";
import { cpSync, existsSync, mkdtempSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawn } from "node:child_process";

const CDP_PORT = 9360;
const SITE_PORT = 8802;
const EXT_ID = "ephbmdbeeojcakflcclkghdgoabmkfga";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const readings = [];
const site = createServer((req, res) => {
  const u = new URL(req.url, "http://x");
  if (u.pathname === "/vis") {
    readings.push({ at: Date.now(), hidden: u.searchParams.get("h"), vis: u.searchParams.get("v") });
    console.log(`[page] t+${((Date.now() - t0) / 1000).toFixed(0)}s hidden=${u.searchParams.get("h")} vis=${u.searchParams.get("v")}`);
  }
  res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
  res.end(`<!doctype html><html><body><p>diag4 visibility beacon</p><script>
    setInterval(function () {
      try { fetch("/vis?h=" + document.hidden + "&v=" + document.visibilityState); } catch (e) {}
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
  const profile = mkdtempSync(join(tmp, "rh-diag4-"));
  cpSync(srcProfile, profile, { recursive: true });

  const exe = chromium.executablePath();
  chromeProc = spawn(String(exe), [
    `--user-data-dir=${profile}`,
    `--remote-debugging-port=${CDP_PORT}`,
    "--window-size=1200,800",
    "--no-first-run",
    "--no-default-browser-check",
    "--disable-session-crashed-bubble",
    `http://127.0.0.1:${SITE_PORT}/probe`,
  ], { detached: false, stdio: "ignore" });

  let browser = null;
  for (let i = 0; i < 30 && !browser; i++) {
    browser = await chromium.connectOverCDP(`http://127.0.0.1:${CDP_PORT}`).catch(() => null);
    if (!browser) await sleep(1000);
  }
  if (!browser) throw new Error("CDP không lên");
  const bs = await browser.newBrowserCDPSession();
  const t0 = Date.now();

  // đợi beacon đầu tiên (page visible)
  for (let i = 0; i < 15 && readings.length === 0; i++) await sleep(1000);
  console.log(`[base] readings=${readings.length} — hidden=${readings[readings.length - 1]?.hidden} (kỳ vọng false)`);

  // cover: tạo tab mới qua CDP Target.createTarget (tab mới active, cùng window)
  const { targetId: coverId } = await bs.send("Target.createTarget", { url: "about:blank" });
  console.log(`[cover] targetId=${coverId} — tab mới (about:blank) active`);
  await sleep(8000);
  const afterCover = readings[readings.length - 1];
  console.log(`[after-cover 8s] hidden=${afterCover?.hidden} vis=${afterCover?.vis} — readings=${readings.length}`);

  // đón thêm 12s nữa
  await sleep(12000);
  const last = readings[readings.length - 1];
  const hiddenCount = readings.filter((r) => r.hidden === "true").length;
  console.log(`[final] hidden=${last?.hidden} — số reading hidden=true: ${hiddenCount}/${readings.length}`);
  console.log(`\nKẾT LUẬN: ${hiddenCount > 0 ? "tab ẨN hoạt động native (visibilitychange thật) → run18 POST-lúc-ẩn là hành vi extension thật (nghi bug sản phẩm: chip fire khi tab ẩn)" : "tab KHÔNG bao giờ hidden trong chromium build này (kể cả không CDP-attach) → harness limitation: switch-tab không sinh document.hidden → C8 phải đo bằng cách khác (window thật / thiết bị thật)"}`);

  await bs.send("Target.closeTarget", { targetId: coverId }).catch(() => {});
  try { browser.close(); } catch { /* */ }
  if (chromeProc.pid) spawn("taskkill", ["/PID", String(chromeProc.pid), "/T", "/F"], { stdio: "ignore" });
  site.close();
} catch (e) {
  console.error("FATAL:", e);
  if (chromeProc?.pid) spawn("taskkill", ["/PID", String(chromeProc.pid), "/T", "/F"], { stdio: "ignore" });
  site.close();
  process.exitCode = 1;
}
