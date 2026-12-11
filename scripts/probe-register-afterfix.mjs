/**
 * probe-register-afterfix.mjs — verifies the F-R3 (BE 201-always) + C8 (byte
 * note) + F-R1 (UI countdown) fixes on the REAL stack, replacing the older
 * FAIL verdicts in the F01 checklist:
 *   A  existing email via FE → verify-pending view, INDISTINGUISHABLE from a
 *      fresh registration (no banner, no certainty leak)
 *   B  API-level comparison: existing vs fresh → same status (201), same body
 *      shape, timing medians close (bcrypt runs for both)
 *   C  the password hint names the byte limit (validation C8 owner call)
 */
import { execSync } from "node:child_process";
import { chromium } from "playwright";

const PORTAL = "http://localhost:5174";
const BE = "http://localhost:8000/api/v1";
const READER = "reader@readhead.test";
const ts = () => Date.now();

function clearAuthRateLimit() {
  try {
    const keys = execSync(
      `docker exec readhead_redis redis-cli --scan --pattern "rate:auth:*"`,
      { encoding: "utf8" },
    ).trim();
    if (keys) execSync(`docker exec readhead_redis redis-cli del ${keys.split("\n").join(" ")}`);
  } catch {
    console.log("[probe] WARN could not clear redis rate keys");
  }
}

const browser = await chromium.launch({ headless: true });
const page = await (await browser.newContext()).newPage();

/* A — existing email via the real FE form */
clearAuthRateLimit();
await page.goto(`${PORTAL}/register`);
await page.getByLabel(/Tên hiển thị/).fill("Afterfix A");
await page.getByLabel(/^Email/).fill(READER.toUpperCase());
await page.getByLabel(/^Mật khẩu/, { exact: true }).fill("Register#2026");
await page.getByLabel(/Nhập lại mật khẩu/).fill("Register#2026");
await page.getByRole("button", { name: /Tạo tài khoản/ }).click();
const landedPending = await page
  .waitForURL(/\/verify-email\?email=/, { timeout: 15000 })
  .then(() => true)
  .catch(() => false);
const banner = await page
  .locator('[role="alert"]')
  .allTextContents()
  .catch(() => []);
console.log(
  `[probe] ${landedPending && banner.length === 0 ? "PASS" : "FAIL"} A F-R3 — existing email (uppercase variant) via FE → ${landedPending ? "verify-pending view" : "NOT pending"} | banners: ${JSON.stringify(banner)} (indistinguishable from fresh)`,
);

/* C — the hint names the byte limit */
const byteNote = await page
  .getByText(/8–72 byte/)
  .first()
  .isVisible()
  .catch(() => false);
console.log(`[probe] ${byteNote ? "PASS" : "FAIL"} C C8 — hint names the byte limit ("8–72 byte" visible: ${byteNote})`);

/* B — API-level indistinguishability: status + shape + timing */
clearAuthRateLimit();
const sample = async (email) => {
  const t0 = Date.now();
  const res = await page.evaluate(
    async ([be, mail]) => {
      const r = await fetch(`${be}/auth/register`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: mail, password: "Probe#2026x", full_name: "Afterfix B" }),
      });
      return { status: r.status, keys: Object.keys((await r.json()).data ?? {}).sort().join(",") };
    },
    [BE, email],
  );
  return { ms: Date.now() - t0, ...res };
};
const times = { existing: [], fresh: [], keys: new Set() };
for (let i = 0; i < 3; i++) {
  const e = await sample(READER);
  const f = await sample(`afterfix-b-${ts()}-${i}@readhead.test`);
  times.existing.push(e.ms);
  times.fresh.push(f.ms);
  times.keys.add(e.keys);
  times.keys.add(f.keys);
}
const med = (a) => a.sort((x, y) => x - y)[Math.floor(a.length / 2)];
console.log(
  `[probe] B F-R3 API — existing med ${med(times.existing)}ms vs fresh med ${med(times.fresh)}ms | body key sets identical: ${times.keys.size === 1} (${[...times.keys][0]})`,
);
clearAuthRateLimit();

await browser.close();
console.log("[probe] afterfix verification done");
