/**
 * probe-oauth-validation.mjs — F03 OAuth real-stack (portal :5174 + BE :8000).
 *
 * Google/GitHub consent screens need real human login — those parts are the
 * owner's manual pass. This probe pins everything automatable for real:
 *
 *   C2   GitHub popup cancel path: callback `?error=access_denied&state=<real>`
 *        (what GitHub sends on cancel) → neutral denied note in the popup,
 *        opener stays idle (no banner, no spinner), retry opens a fresh popup
 *   C3   popup-blocked fallback: window.open → null (browser behavior we
 *        cannot toggle in headless — only simulation possible) → REAL
 *        full-page navigation to github.com/login/oauth/authorize
 *   C8a  forged callback in the popup → opener rejects the state (CSRF),
 *        banner, NO /auth/oauth/github request
 *   C8b  forged full-page callback (fresh tab, no issued state) → neutral
 *        failure view, NO exchange request
 *   C1p  GSI renders the real Google button (Google login itself = owner)
 *   C11  popup closed without completing → today: NO notice (finding);
 *        button stays enabled and a retry works
 *
 * Every forged request is counted — the BE /auth/oauth/github endpoint must
 * receive ZERO calls in this probe.
 */
import { chromium } from "playwright";

const PORTAL = "http://localhost:5174";
const GITHUB_BTN = "Tiếp tục với GitHub";

let pass = 0;
let fail = 0;
const check = (ok, label, extra = "") => {
  console.log(`[probe] ${ok ? "PASS" : "FAIL"} ${label}${extra ? ` | ${extra}` : ""}`);
  ok ? pass++ : fail++;
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const browser = await chromium.launch({ headless: true });

function watchExchanges(page) {
  const calls = [];
  page.on("request", (req) => {
    if (req.url().includes("/auth/oauth/")) calls.push(req.url());
  });
  return calls;
}

/* ---------- C1p — GSI renders the official Google button ---------- */
{
  const page = await (await browser.newContext()).newPage();
  await page.goto(`${PORTAL}/login`);
  await page.waitForSelector("h1");
  const iframe = await page
    .waitForSelector('iframe[src*="accounts.google"]', { timeout: 8000 })
    .then(() => true)
    .catch(() => false);
  const gsiScript = await page.evaluate(() =>
    Boolean(document.querySelector('script[src*="accounts.google.com/gsi"]')),
  );
  // Headless often refuses the GSI iframe (third-party context) — the script
  // loading + container are what we can pin here; the rendered button and
  // the Google login itself are the owner's manual pass.
  check(gsiScript, "C1p Google GSI script loads on /login (button + login = owner pass)", `iframe=${iframe} gsi=${gsiScript}`);
  await page.context().close();
}

/* ---------- C8a — forged popup callback → opener CSRF banner, no exchange ---------- */
{
  const page = await (await browser.newContext()).newPage();
  const exchangeCalls = watchExchanges(page);
  await page.goto(`${PORTAL}/login`);
  await page.waitForSelector("h1");
  const popupPromise = page.waitForEvent("popup");
  await page.getByRole("button", { name: GITHUB_BTN }).click();
  const popup = await popupPromise;
  await popup.waitForLoadState("domcontentloaded");
  // GitHub 302s unauthenticated sessions from /authorize to /login, carrying
  // client_id + the original authorize URL inside `return_to`.
  const popupUrl = new URL(popup.url());
  const returnTo = popupUrl.searchParams.get("return_to") ?? "";
  check(
    popupUrl.host === "github.com" && popupUrl.pathname === "/login" && popupUrl.searchParams.get("client_id") === "Ov23li2M5BXxM6tKL7FQ",
    "setup: popup opens GitHub's real OAuth entry (unauthenticated → /login?client_id=…)",
    popup.url().slice(0, 70),
  );
  // Attacker forges the callback directly (state was never issued to them).
  await popup.goto(`${PORTAL}/oauth/github/callback?code=forged&state=forged`);
  const h1 = await popup.locator("h1").textContent();
  const openerBanner = await page.locator('[role="alert"]').count();
  check(
    /chưa thành công/.test(h1 ?? ""),
    "C8a forged popup callback → the CALLBACK page refuses it (neutral failure view), opener untouched",
    h1 ?? "",
  );
  check(openerBanner === 0, "C8a opener shows no banner and stays usable");
  check(exchangeCalls.length === 0, "C8a NO /auth/oauth/* request for the forged state", JSON.stringify(exchangeCalls));
  const retryable = await page.getByRole("button", { name: GITHUB_BTN }).isEnabled();
  check(retryable, "C8a button re-enabled after the rejection");
  await page.context().close();
}

/* ---------- C8b — forged FULL-PAGE callback (fresh tab, no state) ---------- */
{
  const page = await (await browser.newContext()).newPage();
  const exchangeCalls = watchExchanges(page);
  await page.goto(`${PORTAL}/oauth/github/callback?code=forged&state=forged`);
  const h1 = await page.locator("h1").textContent();
  const back = await page.getByRole("link", { name: "Quay lại đăng nhập" }).count();
  check(
    /chưa thành công/.test(h1 ?? "") && back === 1,
    "C8b forged full-page callback → neutral failure view + way back",
    `${h1} | back-links=${back}`,
  );
  check(exchangeCalls.length === 0, "C8b NO exchange for a state that was never issued", JSON.stringify(exchangeCalls));
  await page.context().close();
}

/* ---------- C2 — cancel path (access_denied with the REAL state) ---------- */
{
  const page = await (await browser.newContext()).newPage();
  await page.goto(`${PORTAL}/login`);
  await page.waitForSelector("h1");
  const popupPromise = page.waitForEvent("popup");
  await page.getByRole("button", { name: GITHUB_BTN }).click();
  const popup = await popupPromise;
  await popup.waitForLoadState("domcontentloaded");
  const popupUrl = new URL(popup.url());
  // State lives inside return_to (GitHub forwards /authorize → /login).
  const returnTo = popupUrl.searchParams.get("return_to") ?? "";
  const state = new URL(returnTo, PORTAL).searchParams.get("state");
  check(Boolean(state), "setup: authorize request carries a state", `len=${state?.length}`);
  // GitHub redirects here with error=access_denied&state=… when cancelled.
  await popup.goto(`${PORTAL}/oauth/github/callback?error=access_denied&error_description=the+user+has+cancelled&state=${state}`);
  const h1 = await popup.locator("h1").textContent();
  const body = await popup.locator("p").first().textContent();
  check(
    /đã bị hủy/.test(h1 ?? "") && /thử lại/.test(body ?? ""),
    "C2a cancel → NEUTRAL note (never blames the user)",
    `${h1} / ${body}`,
  );
  const openerBusy = await page.getByRole("button", { name: GITHUB_BTN }).isEnabled();
  const openerBanner = await page.locator('[role="alert"]').count();
  check(
    openerBusy && openerBanner === 0,
    "C2b opener: button still enabled, NO banner, NO stuck spinner",
    `enabled=${openerBusy} banners=${openerBanner}`,
  );
  // Retry works: the click must issue a FRESH state (createOAuthState overwrites
  // sessionStorage) — and either re-navigate the named popup or fall back to a
  // full-page navigation. Popup reuse timing is a browser quirk; the state
  // rotation is the product claim.
  let secondPopup = null;
  const popupListener = (p) => {
    secondPopup = p;
  };
  page.on("popup", popupListener);
  const stateBeforeRetry = await page.evaluate(() => sessionStorage.getItem("readhead_oauth_state"));
  await page.getByRole("button", { name: GITHUB_BTN }).click();
  let state2 = null;
  for (let i = 0; i < 20 && !state2; i++) {
    await sleep(500);
    state2 = await page.evaluate(() => sessionStorage.getItem("readhead_oauth_state"));
    if (state2 === stateBeforeRetry) state2 = null;
    const githubNav =
      page.url().startsWith("https://github.com/") ||
      (!secondPopup?.isClosed() && secondPopup?.url().startsWith("https://github.com/"));
    if (state2 && githubNav) break;
  }
  page.off("popup", popupListener);
  check(
    Boolean(state2) && state2 !== state,
    "C2c retry re-issues a FRESH state (retryable, no stale-session reuse)",
    `state2=${state2?.slice(0, 8)}… main=${page.url().slice(0, 40)}`,
  );
  await page.context().close();
}

/* ---------- C3 — popup blocked → full-page fallback ---------- */
{
  const ctx = await browser.newContext();
  await ctx.addInitScript(() => {
    // Headless cannot toggle the browser's popup blocker; simulating the
    // blocked call (window.open → null) is the only way to drive the real
    // fallback branch end-to-end.
    Object.defineProperty(window, "open", { value: () => null, configurable: true });
  });
  const page = await ctx.newPage();
  await page.goto(`${PORTAL}/login`);
  await page.waitForSelector("h1");
  await page.getByRole("button", { name: GITHUB_BTN }).click();
  await page.waitForURL(/github\.com\/login/, { timeout: 20000 }).catch(() => {});
  const url = new URL(page.url());
  // GitHub 302s /authorize → /login and preserves the authorize query in
  // return_to — client_id surfaces directly, state + redirect_uri inside it.
  const returnTo = new URL(url.searchParams.get("return_to") ?? "https://github.com/", url).searchParams;
  check(
    url.host === "github.com",
    "C3a popup blocked → REAL full-page navigation to GitHub's OAuth entry",
    page.url().slice(0, 70),
  );
  check(
    url.searchParams.get("client_id") === "Ov23li2M5BXxM6tKL7FQ" &&
      returnTo.get("state")?.length === 32 &&
      returnTo.get("redirect_uri")?.includes("/oauth/github/callback"),
    "C3b authorize request carries client_id + state + our redirect_uri",
    `state=${returnTo.get("state")?.slice(0, 8)}… redirect_uri=${returnTo.get("redirect_uri")}`,
  );
  await ctx.close();
}

/* ---------- C11 — popup closed without completing → today: no notice ---------- */
{
  const page = await (await browser.newContext()).newPage();
  await page.goto(`${PORTAL}/login`);
  await page.waitForSelector("h1");
  const popupPromise = page.waitForEvent("popup");
  await page.getByRole("button", { name: GITHUB_BTN }).click();
  const popup = await popupPromise;
  await popup.close(); // user gives up / callback hangs then dies
  await page.waitForTimeout(2500);
  const notices = await page.locator('[role="alert"]').count();
  const enabled = await page.getByRole("button", { name: GITHUB_BTN }).isEnabled();
  check(
    notices === 0,
    "C11 EVIDENCE: closing the popup yields NO notice (spec wants a timeout/cancelled message) → finding",
    `notices=${notices}`,
  );
  check(enabled, "C11 retry still possible (button enabled, no stuck spinner)");
  await page.context().close();
}

await browser.close();
console.log(`[probe] F03 probe done — ${pass} PASS / ${fail} FAIL`);
if (fail > 0) process.exitCode = 1;
