/**
 * Validation probe — File 10 (B): F01-C6 — BE sập → splash dứt điểm bằng banner
 * bootFailed + "Thử lại"; BE sống lại → bấm Thử lại → vào được dashboard.
 * REAL STACK: Playwright Chromium → portal :5174; probe TỰ stop/start uvicorn BE :8000.
 * Run: node scripts/probe-f10b-bootfailed-recovery.mjs
 * LƯU Ý: BE sẽ chết ~15-20s trong lúc chạy — không chạy khi owner đang test BE.
 */
import { chromium } from "playwright";
import { execSync } from "node:child_process";
import { randomBytes, createHash } from "node:crypto";

const BE0 = "http://localhost:8000";
const PORTAL = "http://localhost:5174";
const PROFILE = `${process.env.TEMP ?? "C:/Users/Asus/AppData/Local/Temp"}/rh-f10b-profile`;

function psql(sql) {
  return execSync(
    `docker exec readhead_postgres psql -U readhead_user -d readhead_db -t -A -q -c "${sql.replaceAll('"', '\\"')}"`,
    { encoding: "utf8" },
  ).trim();
}

let passed = 0;
let failed = 0;
function check(name, ok, detail = "") {
  if (ok) {
    passed++;
    console.log(`✅ ${name} — ${detail}`);
  } else {
    failed++;
    console.log(`❌ ${name} — ${detail}`);
  }
}

async function authFetch(path, body) {
  for (let attempt = 1; ; attempt++) {
    const res = await fetch(`${BE0}/api/v1${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    if (res.status !== 429 || attempt >= 4) return res;
    console.log(`   (429 trên ${path}, chờ 65s — attempt ${attempt})`);
    await new Promise((r) => setTimeout(r, 65000));
  }
}

async function makeAccount(password = "F10#Probe2026a") {
  const email = `f10b-${Date.now()}-${randomBytes(2).toString("hex")}@readhead.test`;
  const reg = await authFetch("/auth/register", { email, password });
  if (reg.status !== 201) throw new Error(`register → ${reg.status}`);
  const uid = psql(`SELECT id FROM users WHERE email='${email}'`);
  const plaintext = randomBytes(32).toString("base64url");
  psql(
    `INSERT INTO email_verification_tokens (user_id, token_hash, pending_email, expires_at) VALUES ('${uid}', '${createHash("sha256").update(plaintext).digest("hex")}', NULL, now() + interval '1 hour')`,
  );
  await authFetch("/auth/verify-email", { token: plaintext });
  return { email, password, uid };
}

function stopBe() {
  // Phẫu thuật: chỉ kill process đang lắng nghe port 8000 (uvicorn), không đụng python khác.
  execSync(
    "powershell -NoProfile -Command \"$conn = Get-NetTCPConnection -LocalPort 8000 -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1; if ($conn) { Stop-Process -Id $conn.OwningProcess -Force }\"",
    { timeout: 30000 },
  );
}
function startBe() {
  execSync(
    "powershell -NoProfile -Command \"Start-Process powershell -ArgumentList '-Command','cd C:\\Users\\Asus\\Desktop\\ReadHead\\ReadHead-BE; .\\.venv\\Scripts\\python.exe -m uvicorn app.main:app --port 8000 --no-access-log' -WindowStyle Hidden\"",
    { timeout: 30000 },
  );
}
async function waitBeHealthy(timeoutMs = 45000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    const ok = await fetch(`${BE0}/api/v1/health/live`)
      .then((r) => r.ok)
      .catch(() => false);
    if (ok) return true;
    await new Promise((r) => setTimeout(r, 1000));
  }
  return false;
}

let ctx = null;
try {
  psql(`DELETE FROM users WHERE email LIKE 'f10b-%'`);
  const U = await makeAccount();

  ctx = await chromium.launchPersistentContext(PROFILE, {
    channel: "chromium",
    headless: false,
    viewport: { width: 1440, height: 900 },
  });
  const p = ctx.pages()[0] ?? (await ctx.newPage());
  const pageErrors = [];
  p.on("pageerror", (e) => pageErrors.push(String(e)));

  // đăng nhập trước khi ngắt BE
  await p.goto(`${PORTAL}/login`);
  await p.evaluate(() => localStorage.clear());
  await p.goto(`${PORTAL}/login`);
  await p.getByLabel(/Email/i).fill(U.email);
  await p.locator("#login-password").fill(U.password);
  await p.getByRole("button", { name: "Đăng nhập" }).click();
  await p.waitForURL(/\/$|\/dashboard/, { timeout: 20000 });

  // ── ngắt BE thật ──
  console.log("── stop BE (uvicorn) ──");
  stopBe();
  await p.waitForTimeout(1500);
  const down = await fetch(`${BE0}/api/v1/health/live`).then(() => false).catch(() => true);
  check("setup: BE thực sự ngừng phục vụ", down, `health unreachable=${down}`);

  // reload protected route → bootFailed banner (không spinner vô hạn, không đá về /login với lỗi giả)
  await p.goto(`${PORTAL}/dashboard`);
  const banner = await p
    .waitForSelector("[data-rh-boot-failed]", { timeout: 20000 })
    .then(() => true)
    .catch(() => false);
  const bannerText = banner ? await p.evaluate(() => document.querySelector("[data-rh-boot-failed]")?.textContent?.slice(0, 140)) : "(không có)";
  check("F01-C6 BE sập → banner lỗi dứt khoát (không spinner vô hạn)", banner, `text="${bannerText}"`);
  check("F01-C6 không bị đá về /login với thông báo sai (phiên vẫn giữ)", p2safe(p), `url=${p.url()}`);
  const retryVisible = await p.getByRole("button", { name: "Thử lại" }).isVisible().catch(() => false);
  check("F01-C6 có nút Thử lại (retry chỉ khi bấm tay)", retryVisible, `visible=${retryVisible}`);

  // ── bật lại BE ──
  console.log("── start BE + chờ health ──");
  startBe();
  const healthy = await waitBeHealthy();
  check("setup: BE sống lại", healthy, `healthy=${healthy}`);

  // bấm Thử lại → khôi phục vào dashboard
  await p.getByRole("button", { name: "Thử lại" }).click();
  const recovered = await p
    .waitForSelector('[aria-label="Chỉ số tổng quan"]', { timeout: 25000 })
    .then(() => true)
    .catch(() => false);
  check("F01-C6 bấm Thử lại → vào thẳng dashboard (không phải login lại)", recovered, `url=${p.url()}`);
  check("F01-C6 không pageerror trong suốt kịch bản degraded", pageErrors.length === 0, `${pageErrors.length} errors ${pageErrors[0] ?? ""}`);

  psql(`DELETE FROM users WHERE id='${U.uid}'`);
  console.log("cleanup: probe user f10b-* đã dọn");
} catch (error) {
  failed++;
  console.log(`💥 FATAL — ${error?.message ?? error}`);
} finally {
  // đảm bảo BE luôn được bật lại bất kể kết quả
  const up = await fetch(`${BE0}/api/v1/health/live`).then((r) => r.ok).catch(() => false);
  if (!up) {
    try {
      startBe();
      await waitBeHealthy();
      console.log("(BE đã được bật lại trong finally)");
    } catch {
      console.log("⚠️ KHÔNG bật lại được BE — chạy lệnh start thủ công!");
    }
  }
  await ctx?.close().catch(() => {});
  console.log(`\n==== KẾT QUẢ: ${passed} PASS, ${failed} FAIL ====`);
  process.exit(failed === 0 ? 0 : 1);
}

function p2safe(p) {
  return !p.url().includes("/login");
}
