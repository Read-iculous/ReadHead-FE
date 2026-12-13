/**
 * LH-run (API mode) — Lighthouse 5 trang chính portal (F08-C9) qua Node API
 * + chrome-launcher với userDataDir TƯỜNG MINH (CLI bỏ qua flag này).
 * Trang authed dùng profile đã login (probe-manual-lh-prep.mjs).
 * Kết quả: scripts/probe-manual-lh-results.json
 * Run: node scripts/probe-manual-lh-run.mjs
 */
import { readFileSync, writeFileSync, mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";

const PORTAL = "http://localhost:5174";
const TEMP = process.env.TEMP ?? "C:/Users/Asus/AppData/Local/Temp";
const OUT = join(TEMP, "rh-lh-out");
const USER_DIR = join(TEMP, "rh-lh-user");
const ADMIN_DIR = join(TEMP, "rh-lh-admin");

const pages = [
  { name: "login-public", url: `${PORTAL}/login`, dir: null },
  { name: "dashboard", url: `${PORTAL}/dashboard`, dir: USER_DIR },
  { name: "highlights", url: `${PORTAL}/highlights`, dir: USER_DIR },
  { name: "conversations", url: `${PORTAL}/conversations`, dir: USER_DIR },
  { name: "settings", url: `${PORTAL}/settings`, dir: USER_DIR },
  { name: "admin-telemetry", url: `${PORTAL}/admin/telemetry`, dir: ADMIN_DIR },
];

rmSync(OUT, { recursive: true, force: true });
mkdirSync(OUT, { recursive: true });

const { launch } = await import("chrome-launcher");
const lhMod = await import("lighthouse");
const lighthouse = lhMod.default ?? lhMod.lighthouse ?? lhMod;

const results = [];
for (const page of pages) {
  console.log(`--- scan ${page.name} …`);
  let chrome;
  try {
    chrome = await launch({
      chromeFlags: ["--headless=new", "--disable-gpu", "--no-first-run", "--window-size=1350,940"],
      ...(page.dir ? { userDataDir: page.dir } : {}),
    });
    const options = {
      port: chrome.port,
      onlyCategories: ["performance", "accessibility", "best-practices"],
      disableStorageReset: true, // giữ localStorage token của profile
      formFactor: "desktop",
      screenEmulation: { disabled: true },
      throttling: { rttMs: 40, throughputKbps: 10 * 1024, requestLatencyMs: 0, downloadThroughputKbps: 10 * 1024, uploadThroughputKbps: 10 * 1024, cpuSlowdownMultiplier: 1 },
    };
    const result = await lighthouse(page.url, options);
    const lhr = result.lhr;
    const cats = lhr.categories ?? {};
    const a11yRefs = new Set((cats.accessibility?.auditRefs ?? []).map((r) => r.id));
    const serious = Object.values(lhr.audits ?? {})
      .filter((a) => a.score !== null && a.score < 0.9 && a11yRefs.has(a.id))
      .map((a) => `${a.id} (score=${a.score})`);
    const scores = {
      performance: cats.performance ? Math.round(cats.performance.score * 100) : null,
      accessibility: cats.accessibility ? Math.round(cats.accessibility.score * 100) : null,
      bestPractices: cats["best-practices"] ? Math.round(cats["best-practices"].score * 100) : null,
    };
    results.push({ page: page.name, finalUrl: lhr.finalDisplayedUrl, scores, a11yNotPerfect: serious });
    console.log(`   ${lhr.finalDisplayedUrl} → P=${scores.performance} A=${scores.accessibility} BP=${scores.bestPractices}${serious.length ? ` | ⚠ ${serious.join("; ")}` : " | a11y sạch"}`);
  } catch (e) {
    console.log(`   FAIL: ${String(e).slice(0, 140)}`);
    results.push({ page: page.name, error: String(e).slice(0, 200) });
  } finally {
    try {
      await chrome?.kill?.();
    } catch {
      /* ignore */
    }
  }
}

writeFileSync("scripts/probe-manual-lh-results.json", JSON.stringify(results, null, 2), "utf8");
console.log("==== XONG — scripts/probe-manual-lh-results.json ====");
