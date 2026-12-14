/**
 * probe-auth-i18n.mjs — real-stack verification of the i18n wiring
 * (C18 / F-R4) + show/hide password (F-R5) + F-R2 field attribution on the
 * REAL portal :5174 against the REAL BE :8000:
 *   1  /register renders the vi/en toggle; switching to EN re-renders every
 *      auth string (heading, labels, hint, byte note, submit)
 *   2  switching back to VI restores the original copy
 *   3  show/hide toggles flip input type password <-> text on /register
 *      and /login (aria-label swaps too)
 *   4  F-R2: a real BE 422 for a bad password names ONLY the password slot
 *      (valid email + bad password → single inline error, no email error,
 *      no blanket marking)
 *   5  /verify-email pending + /login render in the active language
 */
import { chromium } from "playwright";

const PORTAL = "http://localhost:5174";
let pass = 0;
let fail = 0;
const check = (ok, label, extra = "") => {
  console.log(`[probe] ${ok ? "PASS" : "FAIL"} — ${label}${extra ? ` | ${extra}` : ""}`);
  ok ? pass++ : fail++;
};

const browser = await chromium.launch({ headless: true });
const page = await (await browser.newContext()).newPage();

/* 1+2 — language toggle on /register */
await page.goto(`${PORTAL}/register`);
await page.waitForSelector("h1");
check(
  (await page.locator("h1").textContent()) === "Tạo tài khoản ReadHead",
  "1a /register defaults to vi (heading)",
);
check(
  (await page.getByLabel("Tên hiển thị (tùy chọn)").count()) === 1,
  "1b vi labels rendered",
);
await page.getByRole("button", { name: "EN", exact: true }).click();
await page.waitForFunction(
  () => document.querySelector("h1")?.textContent === "Create your ReadHead account",
);
check(true, "1c EN switch → heading re-renders");
check(
  (await page.getByLabel("Display name (optional)").count()) === 1 &&
    (await page.getByLabel(/^Password/, { exact: true }).count()) === 1 &&
    (await page.getByRole("button", { name: /Create account/ }).count()) === 1,
  "1d EN labels + submit rendered",
);
check(
  (await page.getByText(/8–72 byte limit/).count()) === 1,
  "1e byte note rendered in EN",
);
check(
  (await page.evaluate(() => document.documentElement.lang)).startsWith("en"),
  "1f <html lang> follows the interface language (BCP-47 en-US)",
);
await page.getByRole("button", { name: "VI", exact: true }).click();
await page.waitForFunction(
  () => document.querySelector("h1")?.textContent === "Tạo tài khoản ReadHead",
);
check(
  (await page.getByLabel("Tên hiển thị (tùy chọn)").count()) === 1,
  "2 VI switch back → labels restored",
);

/* 3 — show/hide password on /register and /login */
const pw = page.getByLabel(/^Mật khẩu$/, { exact: true });
check((await pw.getAttribute("type")) === "password", "3a password starts hidden");
await page.getByRole("button", { name: "Hiện mật khẩu" }).first().click();
check((await pw.getAttribute("type")) === "text", "3b toggle → visible (type=text)");
await page.getByRole("button", { name: "Ẩn mật khẩu" }).first().click();
check((await pw.getAttribute("type")) === "password", "3c toggle back → hidden");
await page.goto(`${PORTAL}/login`);
await page.waitForSelector("h1");
const lpw = page.getByLabel(/^Mật khẩu$/, { exact: true });
await page.getByRole("button", { name: "Hiện mật khẩu" }).click();
check((await lpw.getAttribute("type")) === "text", "3d /login toggle → visible");
await page.getByRole("button", { name: "Ẩn mật khẩu" }).click();
check((await lpw.getAttribute("type")) === "password", "3e /login toggle back → hidden");

/* 4 — F-R2: real BE 422 (register schema: password ≥8) with field=password
     names ONLY that slot — login's password is min 1 → 401, no 422 there. */
await page.goto(`${PORTAL}/register`);
await page.waitForSelector("h1");
await page.getByLabel(/^Email/).fill("reader@readhead.test");
await page.getByLabel(/^Mật khẩu/, { exact: true }).fill("short");
await page.getByLabel(/Nhập lại mật khẩu/).fill("short");
await page.getByRole("button", { name: /Tạo tài khoản/ }).click();
await page.waitForSelector("form p.text-destructive", { timeout: 15000 });
const pwErr = await page.locator("form p.text-destructive").allTextContents();
const emailErrCount = pwErr.filter((x) => x.includes("email")).length;
check(
  pwErr.length === 1 && /Mật khẩu/.test(pwErr[0]) && emailErrCount === 0,
  "4 F-R2 register 422 field=password → only the password slot lights up",
  JSON.stringify(pwErr),
);

/* 5 — /verify-email renders vi */
await page.goto(`${PORTAL}/verify-email?email=probe@readhead.test`);
await page.waitForSelector("h1");
check(
  (await page.locator("h1").textContent()) === "Kiểm tra hộp thư của bạn" &&
    (await page.getByText(/probe@readhead\.test/).count()) === 1,
  "5 /verify-email pending vi + names the inbox address",
);

await browser.close();
console.log(`[probe] done — ${pass} PASS / ${fail} FAIL`);
if (fail > 0) process.exitCode = 1;
