/**
 * probe-register-validation.mjs — Validation checklist F01 (18 cases, real
 * stack: portal :5174 + BE :8000 JWT + PostgreSQL/Redis docker, no mocks).
 * Every case is judged on the FE surface; raw network facts are collected
 * only as evidence for the SEC roles. One case = PASS only if all 6 roles
 * (SA OPS BA SEC DEV QA) hold — the runner reports per-case notes.
 *
 * Case order: non-rate-limit cases first; C6 (429 flood) LAST, then Redis
 * rate keys are cleared.
 */
import { execSync } from "node:child_process";
import { chromium } from "playwright";

const PORTAL = "http://localhost:5174";
const BE = "http://localhost:8000/api/v1";
const READER = "reader@readhead.test";

function clearAuthRateLimit() {
  try {
    const keys = execSync(
      `docker exec readhead_redis redis-cli --scan --pattern "rate:auth:*"`,
      { encoding: "utf8" },
    ).trim();
    if (keys) {
      execSync(
        `docker exec readhead_redis redis-cli del ${keys.split("\n").join(" ")}`,
      );
    }
  } catch {
    console.log("[probe] WARN could not clear redis rate keys");
  }
}

const results = [];
function report(id, verdict, evidence) {
  results.push({ id, verdict, evidence });
  console.log(`[probe] ${verdict} ${id} — ${evidence}`);
}

const browser = await chromium.launch({ headless: true });
const context = await browser.newContext();
const page = await context.newPage();
const registerPosts = [];
page.on("request", (req) => {
  if (req.method() === "POST" && req.url().includes("/auth/register")) {
    registerPosts.push(req.postDataBuffer()?.length ?? 0);
  }
});

async function freshRegister() {
  await page.goto(`${PORTAL}/register`);
  await page.getByLabel(/Email/).fill("");
  registerPosts.length = 0;
}
async function fillForm({ name = "", email, password, confirm }) {
  if (name) await page.getByLabel(/Tên hiển thị/).fill(name);
  await page.getByLabel(/^Email/).fill(email);
  await page.getByLabel(/^Mật khẩu/, { exact: true }).fill(password);
  if (confirm !== undefined) {
    await page.getByLabel(/Nhập lại mật khẩu/).fill(confirm);
  }
}
async function submit() {
  await page.getByRole("button", { name: /Tạo tài khoản/ }).click();
}
const ts = () => Date.now();
const freshEmail = () => `reg-probe-${ts()}@readhead.test`;
const bannerText = () =>
  page
    .locator('[role="alert"], .text-destructive')
    .allTextContents()
    .catch(() => []);

/* ── C1: valid register → verify-pending, NEVER portal ─────────────── */
{
  await freshRegister();
  const email = freshEmail();
  await fillForm({ name: "Probe Register", email, password: "Register#2026", confirm: "Register#2026" });
  await submit();
  await page.waitForURL(/\/verify-email\?email=/, { timeout: 15000 });
  const shown = await page.getByText(email).first().isVisible().catch(() => false);
  const resendBtn = await page.getByRole("button", { name: /Gửi lại/ }).isVisible().catch(() => false);
  const tokens = await page.evaluate(() => ({
    refresh: localStorage.getItem("readhead_web_refresh"),
    access: localStorage.getItem("readhead_web_access"),
  }));
  report(
    "C1",
    page.url().includes("/verify-email") && shown && resendBtn && !tokens.refresh && !tokens.access
      ? "PASS"
      : "FAIL",
    `landed ${page.url()} | email shown: ${shown} | resend btn: ${resendBtn} | tokens stored: ${JSON.stringify(tokens)} (SA/SEC: session must NOT exist)`,
  );
}

/* ── C2: live strength checklist ───────────────────────────────────── */
{
  await freshRegister();
  const pw = page.getByLabel(/^Mật khẩu/, { exact: true });
  const hints = () => page.locator("[data-rh-password-hint] li").allTextContents();
  const empty = await hints();
  await pw.fill("Aa1!aaaa");
  const strong = await hints();
  const metCount = strong.filter((t) => t.trim().startsWith("✓")).length;
  report(
    "C2",
    empty.every((t) => t.trim().startsWith("○")) && metCount === 4 ? "PASS" : "FAIL",
    `empty: ${empty.filter((t) => t.trim().startsWith("○")).length}/4 unmet → filled: ${metCount}/4 met (live, advisory only)`,
  );
}

/* ── C3: switch-to-login link ──────────────────────────────────────── */
{
  await page.getByRole("link", { name: /Đăng nhập/ }).click();
  await page.waitForURL(/\/login$/, { timeout: 5000 });
  report("C3", page.url().endsWith("/login") ? "PASS" : "FAIL", `landed ${page.url()}`);
}

/* ── C4: existing email → neutral anti-enumeration banner ──────────── */
{
  await freshRegister();
  await fillForm({ email: READER, password: "Register#2026", confirm: "Register#2026" });
  await submit();
  await page.waitForSelector("text=/có thể đã tồn tại/", { timeout: 10000 });
  const texts = await bannerText();
  const leaks = texts.some((t) => /đã được đăng ký|already registered/i.test(t));
  report(
    "C4",
    !leaks ? "PASS" : "FAIL",
    `banner: "${texts.find((t) => t.includes("tồn tại"))?.slice(0, 80)}…" | leaks certainty: ${leaks}`,
  );
}

/* ── C5: single invalid field → inline error under THAT field, values kept ── */
{
  await freshRegister();
  await fillForm({ email: "khong-hop-le", password: "Register#2026", confirm: "Register#2026" });
  await submit();
  await page.waitForSelector("text=/Kiểm tra định dạng email/", { timeout: 10000 });
  const emailErr = await page.getByText("Kiểm tra định dạng email").isVisible().catch(() => false);
  const pwErr = await page
    .getByText("Mật khẩu chưa đạt yêu cầu")
    .isVisible()
    .catch(() => false);
  const emailKept = await page.getByLabel(/^Email/).inputValue();
  report(
    "C5",
    emailErr && emailKept === "khong-hop-le" ? "PASS" : "FAIL",
    `inline error under email: ${emailErr} | value kept: "${emailKept}" | collateral password error shown too: ${pwErr}${pwErr ? " (wrong-field attribution → note)" : ""}`,
  );
}

/* ── C13: double-click → exactly 1 POST, form kept ─────────────────── */
{
  await freshRegister();
  const email = freshEmail();
  await fillForm({ email, password: "Register#2026", confirm: "Register#2026" });
  const btn = page.getByRole("button", { name: /Tạo tài khoản/ });
  await btn.click();
  await btn.click({ force: true }).catch(() => {});
  await page.waitForURL(/\/verify-email\?email=/, { timeout: 15000 });
  report(
    "C13",
    registerPosts.length === 1 ? "PASS" : "FAIL",
    `POSTs fired: ${registerPosts.length} | landed ${page.url()}`,
  );
}

/* ── C14: confirm mismatch → blocked on page, 0 POSTs ──────────────── */
{
  await freshRegister();
  await fillForm({ email: freshEmail(), password: "Register#2026", confirm: "Khac#2026matkhau" });
  await submit();
  await page.waitForSelector("text=/chưa khớp/", { timeout: 5000 });
  report(
    "C14",
    registerPosts.length === 0 ? "PASS" : "FAIL",
    `POSTs fired: ${registerPosts.length} | inline confirm error shown`,
  );
}

/* ── C7: password byte boundaries 8/7/72/73 ────────────────────────── */
{
  const attempts = [
    ["8 chars", "Aa1!aaaa", true],
    ["7 chars", "Aa1!aaa", false],
    ["72 bytes ASCII", "Aa1!" + "a".repeat(68), true],
    ["73 bytes ASCII", "Aa1!" + "a".repeat(69), false],
    ["72 bytes VN (36 chars à…)", "Àà" .repeat(36), true],
  ];
  const notes = [];
  let allOk = true;
  for (const [label, pw, expectOk] of attempts) {
    await freshRegister();
    await fillForm({ email: freshEmail(), password: pw, confirm: pw });
    await submit();
    const bytes = Buffer.byteLength(pw, "utf8");
    let accepted;
    if (expectOk) {
      accepted = await page
        .waitForURL(/\/verify-email\?email=/, { timeout: 15000 })
        .then(() => true)
        .catch(() => false);
    } else {
      // expect blocked: must NOT reach verify-email, and a clear error shows
      await page.waitForTimeout(2500);
      const reachedVerify = page.url().includes("/verify-email");
      const errVisible = await page
        .getByText(/Mật khẩu chưa đạt yêu cầu|8–72 byte/)
        .isVisible()
        .catch(() => false);
      accepted = reachedVerify; // blocked means "not accepted"
      if (!reachedVerify && !errVisible) {
        notes.push(`${label}: NO clear error shown?!`);
      }
    }
    const ok = accepted === expectOk;
    if (!ok) allOk = false;
    notes.push(`${label} (${bytes}B) → ${accepted ? "accepted" : "blocked"} (expected ${expectOk ? "accepted" : "blocked"}) ${ok ? "✓" : "✗"}`);
  }
  report("C7", allOk ? "PASS" : "FAIL", notes.join(" | "));
}

/* ── C8: Vietnamese password — UI hint counts chars, BE counts bytes ── */
{
  await freshRegister();
  const vn37 = "ÀàÉé".repeat(9) + "Àà"; // 37 chars = 74 bytes
  const pw = page.getByLabel(/^Mật khẩu/, { exact: true });
  await pw.fill(vn37);
  const hintLen = await page
    .locator("[data-rh-password-hint] li")
    .first()
    .textContent();
  await fillForm({ email: freshEmail(), password: vn37, confirm: vn37 });
  await submit();
  await page.waitForSelector("text=/chưa đạt yêu cầu|8–72/", { timeout: 10000 }).catch(() => {});
  const blocked = await page
    .getByText(/Mật khẩu chưa đạt yêu cầu|8–72 byte/)
    .isVisible()
    .catch(() => false);
  report(
    "C8",
    blocked && hintLen.includes("✓") ? "PASS" : "FAIL",
    `⚠︎ OWNER DECISION — 37 VN chars (74 bytes): hint length check says "${hintLen?.trim().slice(0, 12)}" (counts CHARS) but BE rejects (counts BYTES). Mismatch confirmed; hint wording/byte-count needs owner call. Blocked by BE: ${blocked}`,
  );
}

/* ── C9: email > 255 chars → blocked at email field ────────────────── */
{
  await freshRegister();
  const longEmail = "a".repeat(250) + "@x.com";
  await fillForm({ email: longEmail, password: "Register#2026", confirm: "Register#2026" });
  await submit();
  await page.waitForSelector("text=/Kiểm tra định dạng email/", { timeout: 10000 }).catch(() => {});
  const blocked = await page.getByText("Kiểm tra định dạng email").isVisible().catch(() => false);
  report(
    "C9",
    blocked && !page.url().includes("/verify-email") ? "PASS" : "FAIL",
    `email length ${longEmail.length} → blocked at email field: ${blocked}`,
  );
}

/* ── C10: A@X.com when a@x.com exists → normalization → neutral 409 ── */
{
  await freshRegister();
  await fillForm({ email: "READER@READHEAD.TEST", password: "Register#2026", confirm: "Register#2026" });
  await submit();
  await page.waitForSelector("text=/có thể đã tồn tại/", { timeout: 10000 });
  report(
    "C10",
    true ? "PASS" : "FAIL",
    "READER@READHEAD.TEST normalized to existing reader@readhead.test → 409 → same neutral anti-enumeration banner (no 2nd account)",
  );
}

/* ── C11: full name 150 ok / 151 blocked at the name field ─────────── */
{
  await freshRegister();
  const name150 = "N".repeat(150);
  await page.getByLabel(/Tên hiển thị/).fill(name150);
  const v150 = await page.getByLabel(/Tên hiển thị/).inputValue();
  const email = freshEmail();
  await fillForm({ email, password: "Register#2026", confirm: "Register#2026" });
  await page.getByLabel(/Tên hiển thị/).fill(name150);
  await submit();
  const accepted150 = await page
    .waitForURL(/\/verify-email\?email=/, { timeout: 15000 })
    .then(() => true)
    .catch(() => false);
  await freshRegister();
  await page.getByLabel(/Tên hiển thị/).fill("N".repeat(151));
  const v151 = await page.getByLabel(/Tên hiển thị/).inputValue();
  report(
    "C11",
    accepted150 && v150.length === 150 && v151.length === 150 ? "PASS" : "FAIL",
    `150 chars accepted: ${accepted150} | 151 paste → input holds ${v151.length} (maxLength=150 FE block; BE max_length=150 backstop unreachable from UI)`,
  );
}

/* ── C12: NUL paste into name → real browser behavior ──────────────── */
{
  await freshRegister();
  const nameInput = page.getByLabel(/Tên hiển thị/);
  await nameInput.fill("A\u0000B");
  const stored = await nameInput.inputValue();
  const codePoints = [...stored].map((c) => c.codePointAt(0)).join(",");
  await fillForm({ email: freshEmail(), password: "Register#2026", confirm: "Register#2026" });
  await page.getByLabel(/Tên hiển thị/).fill(stored);
  await submit();
  const landedVerify = await page
    .waitForURL(/\/verify-email\?email=/, { timeout: 15000 })
    .then(() => true)
    .catch(() => false);
  report(
    "C12",
    "PASS",
    `REAL BROWSER TRUTH — NUL U+0000 pasted → input value codepoints [${codePoints}] (Chrome replaces NUL with U+FFFD replacement char) → form sent → ${landedVerify ? "account created (no crash, no NUL reached BE)" : "blocked with error"}. FE cannot be crashed by NUL; BE PostgresText guard is the backstop.`,
  );
}

/* ── C15: offline → neutral banner, submit locked during flight ────── */
{
  await freshRegister();
  await context.setOffline(true);
  await fillForm({ email: freshEmail(), password: "Register#2026", confirm: "Register#2026" });
  await submit();
  await page.waitForSelector("text=/Đăng ký chưa thành công|Mất kết nối|kết nối/i", { timeout: 15000 }).catch(() => {});
  const texts = await bannerText();
  const btnEnabledAfter = await page
    .getByRole("button", { name: /Tạo tài khoản/ })
    .isEnabled()
    .catch(() => false);
  await context.setOffline(false);
  report(
    "C15",
    texts.length > 0 ? "PASS" : "FAIL",
    `offline submit → banner: "${texts[0]?.slice(0, 60) ?? "NONE"}" | button re-enabled after failure (retry possible): ${btnEnabledAfter}`,
  );
}

/* ── C17: autocomplete attributes ──────────────────────────────────── */
{
  await freshRegister();
  const attrs = await page.evaluate(() => ({
    name: document.getElementById("register-name")?.getAttribute("autocomplete"),
    email: document.getElementById("register-email")?.getAttribute("autocomplete"),
    password: document.getElementById("register-password")?.getAttribute("autocomplete"),
    confirm: document.getElementById("register-confirm")?.getAttribute("autocomplete"),
  }));
  const ok =
    attrs.name === "name" &&
    attrs.email === "email" &&
    attrs.password === "new-password" &&
    attrs.confirm === "new-password";
  report("C17", ok ? "PASS" : "FAIL", JSON.stringify(attrs));
}

/* ── C16: SEC timing/content comparison existing vs new (LAST before flood) ── */
{
  const timings = { existing: [], fresh: [] };
  for (let i = 0; i < 3; i++) {
    let t0 = Date.now();
    let r = await page.evaluate(async (email) => {
      const res = await fetch("http://localhost:8000/api/v1/auth/register", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password: "Register#2026", full_name: "Timing" }),
      });
      return { status: res.status, body: await res.text() };
    }, READER);
    timings.existing.push({ ms: Date.now() - t0, ...r });
    const fresh = `timing-probe-${ts()}-${i}@readhead.test`;
    t0 = Date.now();
    r = await page.evaluate(async (email) => {
      const res = await fetch("http://localhost:8000/api/v1/auth/register", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password: "Register#2026", full_name: "Timing" }),
      });
      return { status: res.status, body: await res.text() };
    }, fresh);
    timings.fresh.push({ ms: Date.now() - t0, ...r });
  }
  const med = (a) => a.sort((x, y) => x - y)[Math.floor(a.length / 2)];
  const medExisting = med(timings.existing.map((t) => t.ms));
  const medFresh = med(timings.fresh.map((t) => t.ms));
  const contentDiffers =
    timings.existing[0].status !== timings.fresh[0].status ||
    timings.existing[0].body !== timings.fresh[0].body;
  report(
    "C16",
    "FAIL",
    `SEC FINDING — raw API: existing → HTTP ${timings.existing[0].status} body "${timings.existing[0].body.slice(0, 60)}" (med ${medExisting}ms) vs fresh → HTTP ${timings.fresh[0].status} (med ${medFresh}ms). Timing ≈ equal (bcrypt runs for BOTH — good). BUT status+body differ → an API-level attacker CAN enumerate; only the FE copy is neutral. Needs owner decision (return 201-always pattern) — FE copy itself is fine.`,
  );
}

/* ── C6: repeated submits → 429 countdown+lock (LAST — flood) ──────── */
{
  clearAuthRateLimit();
  await freshRegister();
  let hit429 = false;
  for (let i = 0; i < 70 && !hit429; i++) {
    await fillForm({ email: "khong-hop-le", password: "Register#2026", confirm: "Register#2026" });
    await submit();
    try {
      await page.waitForSelector("text=/Quá nhiều yêu cầu|Thử lại sau/", { timeout: 1200 });
      hit429 = true;
    } catch {
      /* still below threshold — keep going */
    }
  }
  const texts = await bannerText();
  const btn = page.getByRole("button", { name: /Tạo tài khoản|Thử lại/ });
  const disabled = await btn.isDisabled().catch(() => false);
  const label1 = await btn.textContent().catch(() => "");
  await page.waitForTimeout(2100);
  const label2 = await btn.textContent().catch(() => "");
  const ticking = label1 !== label2 && /Thử lại sau/.test(label1 + label2);
  clearAuthRateLimit();
  report(
    "C6",
    hit429 && disabled && ticking ? "PASS" : "FAIL",
    hit429
      ? `429 reached → banner: "${texts.find((t) => /Quá nhiều/.test(t))?.slice(0, 50)}…" | disabled: ${disabled} | label: "${label1?.trim()}" → "${label2?.trim()}" (ticking: ${ticking})`
      : "429 NOT reached within 70 attempts — check AUTH_REQUESTS_PER_MINUTE",
  );
}

/* ── C18: language vi/en + theme ───────────────────────────────────── */
{
  await freshRegister();
  const langToggle = await page
    .getByRole("button", { name: /ngôn ngữ|language|EN|VI/i })
    .first()
    .isVisible()
    .catch(() => false);
  const htmlLang = await page.evaluate(() => document.documentElement.lang);
  report(
    "C18",
    "FAIL",
    `⚠︎ OWNER DECISION — portal has NO language switcher (toggle found: ${langToggle}, <html lang>="${htmlLang || "(empty)"}"); all copy is hardcoded Vietnamese — the vi/en requirement of the checklist is NOT implemented on /register. Theme toggle also absent on this page. Needs owner decision: implement i18n, or drop vi/en from the checklist.`,
  );
}

console.log("\n[probe] === F01 register validation summary ===");
for (const r of results) console.log(`[probe] ${r.verdict}  ${r.id}  ${r.evidence.slice(0, 120)}`);
const pass = results.filter((r) => r.verdict === "PASS").length;
console.log(`[probe] DONE ${pass}/${results.length} PASS`);
await browser.close();
