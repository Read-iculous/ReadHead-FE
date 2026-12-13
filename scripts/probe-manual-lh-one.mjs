/** One-off: Lighthouse /highlights (bị ECONNREFUSED ở lượt trước). */
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const TEMP = process.env.TEMP ?? "C:/Users/Asus/AppData/Local/Temp";
const { launch } = await import("chrome-launcher");
const lhMod = await import("lighthouse");
const lighthouse = lhMod.default ?? lhMod.lighthouse ?? lhMod;

let chrome;
try {
  chrome = await launch({
    chromeFlags: [
      "--headless=new",
      "--disable-gpu",
      "--no-first-run",
      "--window-size=1350,940",
      `--user-data-dir=${join(TEMP, "rh-lh-user-hl")}`,
    ],
  });
  // Chrome với profile copy lớn có thể chậm mở debugger port → retry connect.
  let result = null;
  let lastErr = null;
  for (let attempt = 1; attempt <= 3 && !result; attempt++) {
    try {
      result = await lighthouse(`${"http://localhost:5174"}/highlights`, {
        port: chrome.port,
        onlyCategories: ["performance", "accessibility", "best-practices"],
        disableStorageReset: true,
        formFactor: "desktop",
        screenEmulation: { disabled: true },
        throttling: { rttMs: 40, throughputKbps: 10 * 1024, requestLatencyMs: 0, downloadThroughputKbps: 10 * 1024, uploadThroughputKbps: 10 * 1024, cpuSlowdownMultiplier: 1 },
      });
    } catch (e) {
      lastErr = e;
      console.log(`   (connect attempt ${attempt} fail: ${String(e).slice(0, 80)} — retry sau 5s)`);
      await new Promise((r) => setTimeout(r, 5000));
    }
  }
  if (!result) throw lastErr;
  const lhr = result.lhr;
  const cats = lhr.categories ?? {};
  const a11yRefs = new Set((cats.accessibility?.auditRefs ?? []).map((r) => r.id));
  const serious = Object.values(lhr.audits ?? {})
    .filter((a) => a.score !== null && a.score < 0.9 && a11yRefs.has(a.id))
    .map((a) => `${a.id} (score=${a.score})`);
  const entry = {
    page: "highlights",
    finalUrl: lhr.finalDisplayedUrl,
    scores: {
      performance: Math.round(cats.performance.score * 100),
      accessibility: Math.round(cats.accessibility.score * 100),
      bestPractices: Math.round(cats["best-practices"].score * 100),
    },
    a11yNotPerfect: serious,
  };
  console.log(`${entry.finalUrl} → P=${entry.scores.performance} A=${entry.scores.accessibility} BP=${entry.scores.bestPractices}${serious.length ? ` | ⚠ ${serious.join("; ")}` : " | a11y sạch"}`);
  const path = "scripts/probe-manual-lh-results.json";
  const all = JSON.parse(readFileSync(path, "utf8"));
  const idx = all.findIndex((r) => r.page === "highlights");
  if (idx >= 0) all[idx] = entry;
  else all.push(entry);
  writeFileSync(path, JSON.stringify(all, null, 2), "utf8");
} finally {
  try {
    await chrome?.kill?.();
  } catch {
    /* ignore */
  }
}
