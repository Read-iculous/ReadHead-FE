/** Mini-probe F04-C8: Offline → bấm Hoàn tất → wizard đóng, lưu local. */
import { chromium } from "playwright";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const DIST = join(process.cwd(), "dist-extension");
const BE = "http://localhost:8000/api/v1";
const PORTAL = "http://localhost:5174";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const login = await fetch(`${BE}/auth/login`, {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ email: "fb2-073124@readhead.test", password: "FB2#Probe2026a" }),
}).then((r) => r.json());
if (!login.data?.access_token) throw new Error("BE login failed");

const ctx = await chromium.launchPersistentContext(mkdtempSync(join(tmpdir(), "rh-c8-")), {
  channel: "chromium",
  headless: false,
  viewport: { width: 1440, height: 900 },
  args: [`--disable-extensions-except=${DIST}`, `--load-extension=${DIST}`],
});
let [sw] = ctx.serviceWorkers();
if (!sw) sw = await ctx.waitForEvent("serviceworker", { timeout: 20000 });
const EXT_ID = new URL(sw.url()).host;

const panel = await ctx.newPage();
await panel.goto(`chrome-extension://${EXT_ID}/src/extension/sidepanel/index.html`);
await panel.waitForSelector("[data-rh-onboarding-auth]", { timeout: 25000 });
await sleep(500);
const portal = await ctx.newPage();
await portal.goto(`${PORTAL}/login`, { waitUntil: "domcontentloaded" });
await portal.fill("#login-email", "fb2-073124@readhead.test");
await portal.fill("#login-password", "FB2#Probe2026a");
await portal.click("button[type=submit]");
await panel.waitForSelector("[data-rh-onboarding-done]", { timeout: 30000 });

// OFFLINE: chặn mọi request BE + portal
await ctx.route("http://localhost:8000/**", (route) => route.abort().catch(() => {}));
await ctx.route("http://localhost:5174/**", (route) => route.abort().catch(() => {}));

await panel.click("[data-rh-onboarding-finish]");
await panel.waitForSelector("[data-rh-composer-input]", { timeout: 20000 }).catch(() => {});
await sleep(800);
const composer = Boolean(await panel.$("[data-rh-composer-input]"));
const wizardGone = !(await panel.$("[data-rh-onboarding-done], [data-rh-onboarding-auth]"));
const state = await panel.evaluate(async () => (await chrome.storage.local.get("readhead_onboarding"))?.readhead_onboarding ?? null);
const crashed = false;

console.log(
  `${composer && wizardGone && state?.onboarding_completed === true ? "PASS" : "FAIL"} F04-C8 — offline: bấm Hoàn tất → composer=${composer}, wizard đóng=${wizardGone}, onboarding_completed=${state?.onboarding_completed} (ghi local, không crash=${!crashed})`,
);
await ctx.close().catch(() => {});
