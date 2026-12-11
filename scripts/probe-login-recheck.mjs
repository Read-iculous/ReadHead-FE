/**
 * probe-login-recheck.mjs — F02 recheck after the F-L1/F-L2/F-L3 fixes,
 * real stack (portal :5174 + BE :8000 + PostgreSQL/Redis, no mocks).
 *
 * Previously failing cases:
 *   C2  wrong password → email kept, password WIPED (F-L2)
 *   C5/C8  six consecutive failures → 429 lockout with Retry-After ≤ 900
 *          (F-L1), banner + disabled submit show MINUTES
 *   C13  lockout is per-ACCOUNT: another address still 401, and a second
 *        client on the same locked address also 429
 *   C15  422 field=password → focus jumps to the errored input (F-L3)
 *
 * Cleanup deletes the loginfail counters it created.
 */
import { execSync } from "node:child_process";
import { chromium } from "playwright";

const PORTAL = "http://localhost:5174";
const BE = "http://localhost:8000/api/v1";
const READER = { email: "reader@readhead.test", password: "User#2026Test" };

let pass = 0;
let fail = 0;
const check = (ok, label, extra = "") => {
  console.log(`[probe] ${ok ? "PASS" : "FAIL"} ${label}${extra ? ` | ${extra}` : ""}`);
  ok ? pass++ : fail++;
};

function clearKeys(...patterns) {
  try {
    for (const pattern of patterns) {
      const keys = execSync(
        `docker exec readhead_redis redis-cli --scan --pattern "${pattern}"`,
        { encoding: "utf8" },
      ).trim();
      if (keys) execSync(`docker exec readhead_redis redis-cli del ${keys.split("\n").join(" ")}`);
    }
  } catch {
    console.log("[probe] WARN could not clear redis keys");
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const browser = await chromium.launch({ headless: true });
const page = await (await browser.newContext()).newPage();

/* ---------- C2 — wrong password: neutral banner, email kept, password wiped ---------- */
clearKeys("rate:auth:*", "loginfail:*");
await page.goto(`${PORTAL}/login`);
await page.waitForSelector("h1");
await page.getByLabel(/^Email/).fill(READER.email);
await page.getByLabel(/^Mật khẩu$/, { exact: true }).fill("totally-wrong-pass");
await page.getByRole("button", { name: "Đăng nhập" }).click();
await page.waitForSelector('[role="alert"]', { timeout: 15000 });
const c2banner = await page.locator('[role="alert"]').first().textContent();
const c2email = await page.getByLabel(/^Email/).inputValue();
const c2pw = await page.getByLabel(/^Mật khẩu$/, { exact: true }).inputValue();
check(/chưa đúng/.test(c2banner ?? ""), "C2a neutral banner", c2banner ?? "");
check(c2email === READER.email, "C2b email value kept");
check(c2pw === "", "C2c password WIPED after 401 (F-L2)", `len=${c2pw.length}`);

/* ---------- C5/C8/C13 — per-account lockout (F-L1) ---------- */
const victim = "probe-lock-recheck@readhead.test";
await page.getByLabel(/^Email/).fill(victim);
let saw429at = 0;
for (let i = 1; i <= 6; i++) {
  await page.getByLabel(/^Mật khẩu$/, { exact: true }).fill(`wrong-attempt-${i}`);
  await page.getByRole("button", { name: "Đăng nhập" }).click();
  await page.waitForSelector('[role="alert"]', { timeout: 15000 });
  const banner = (await page.locator('[role="alert"]').first().textContent()) ?? "";
  if (/Thử lại sau \d+ phút/.test(banner)) {
    saw429at = i;
    break;
  }
}
const c8banner = (await page.locator('[role="alert"]').first().textContent()) ?? "";
const submitLabel = await page
  .getByRole("button", { name: /Thử lại sau|Đăng nhập/ })
  .first()
  .textContent();
check(
  saw429at === 6 && /Thử lại sau 15 phút/.test(c8banner),
  "C8 6th consecutive failure → 429 lockout, banner names MINUTES (F-L1)",
  `lockedAt=${saw429at} banner="${c8banner}"`,
);
check(
  /Thử lại sau 15 phút/.test(submitLabel ?? "") &&
    (await page.getByRole("button", { name: /Thử lại sau/ }).first().isDisabled()),
  "C5 submit disabled with an exact minutes countdown",
  submitLabel ?? "",
);
/* C13 — the lock is per-ACCOUNT: a second client on the same address 429s,
   a different address is untouched. */
const c13 = await page.evaluate(
  async ([be, mail, other]) => {
    const post = (email) =>
      fetch(`${be}/auth/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password: "another-place-wrong" }),
      }).then((r) => r.status);
    return { locked: await post(mail), other: await post(other) };
  },
  [BE, victim, "probe-lock-recheck-2@readhead.test"],
);
check(
  c13.locked === 429 && c13.other === 401,
  "C13 per-account: second client 429s on the locked address; another address still 401",
  JSON.stringify(c13),
);

/* ---------- C15 — 422 field=password → focus jumps to the errored input (F-L3) ---------- */
clearKeys("rate:auth:*", "loginfail:*");
await page.goto(`${PORTAL}/login`);
await page.waitForSelector("h1");
await page.getByLabel(/^Email/).fill(READER.email);
await page.getByLabel(/^Mật khẩu$/, { exact: true }).fill("x".repeat(100));
await page.getByRole("button", { name: "Đăng nhập" }).click();
await page.waitForSelector("form p.text-destructive", { timeout: 15000 });
const focused = await page.evaluate(() => document.activeElement?.id ?? "");
check(
  focused === "login-password",
  "C15 422 field=password → focus jumps to the errored field (F-L3)",
  `focused=${focused || "(body)"}`,
);

/* ---------- restore: happy login for reader (also clears its counter) ---------- */
await page.getByLabel(/^Email/).fill(READER.email);
await page.getByLabel(/^Mật khẩu$/, { exact: true }).fill(READER.password);
await page.getByRole("button", { name: "Đăng nhập" }).click();
const back = await page
  .waitForURL((u) => !String(u).includes("/login"), { timeout: 20000 })
  .then(() => true)
  .catch(() => false);
check(back, "restore reader@readhead.test → happy login still works (counter cleared)", page.url());

await browser.close();
clearKeys("rate:auth:*", "loginfail:probe*");
console.log(`[probe] F02 recheck done — ${pass} PASS / ${fail} FAIL`);
if (fail > 0) process.exitCode = 1;
