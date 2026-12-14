/**
 * F04-C6 — email THẬT qua Resend (BE-19).
 * 1. Direct Resend API test: key + from + recipient có được chấp nhận không.
 * 2. Đảm bảo account thật tồn tại cho TEST_EMAIL (register + verify qua DB token).
 * 3. Trigger /auth/forgot-password → BE dispatch email reset THẬT → user bấm link.
 * Run: node scripts/probe-manual-f04c6-email.mjs
 */
import { readFileSync } from "node:fs";
import { createHash, randomBytes } from "node:crypto";
import { execSync } from "node:child_process";

const TEST_EMAIL = "23021716@vnu.edu.vn";
const INITIAL_PASSWORD = "RH-Real#2026";
const BE0 = "http://localhost:8000";

function parseEnv(path) {
  const out = {};
  for (const line of readFileSync(path, "utf8").split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && !line.trim().startsWith("#")) out[m[1]] = m[2].replace(/^["']|["']$/g, "");
  }
  return out;
}
const env = parseEnv("../ReadHead-BE/.env");
const key = env.RESEND_API_KEY ?? "";
const from = env.MAIL_FROM_ADDRESS ?? "";
const base = env.APP_BASE_URL ?? "(không đặt)";
console.log(`config: from=${from} app_base_url=${base} key=${key.slice(0, 6)}***`);

function psql(sql) {
  const flat = sql.replace(/\s*\r?\n\s*/g, " ");
  return execSync(
    `docker exec readhead_postgres psql -U readhead_user -d readhead_db -t -A -q -c "${flat.replaceAll('"', '\\"')}"`,
    { encoding: "utf8" },
  ).trim();
}

/* ---- 1. Direct Resend test ---- */
const direct = await fetch("https://api.resend.com/emails", {
  method: "POST",
  headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
  body: JSON.stringify({
    from,
    to: [TEST_EMAIL],
    subject: "[ReadHead QA] Kiểm tra gửi thư thật (F04-C6)",
    html: "<p>Thư test từ probe F04-C6 (13/12/2026).</p><p>Nếu bạn thấy được thư này: RESEND_API_KEY + MAIL_FROM_ADDRESS trong BE .env hoạt động.</p>",
  }),
});
const directBody = await direct.json().catch(() => ({}));
console.log(`direct resend: status=${direct.status} id=${directBody.id ?? JSON.stringify(directBody).slice(0, 160)}`);

/* ---- 2. Account thật cho TEST_EMAIL ---- */
let uid = psql(`SELECT id FROM users WHERE email='${TEST_EMAIL}'`);
if (!uid) {
  const reg = await fetch(`${BE0}/api/v1/auth/register`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: TEST_EMAIL, password: INITIAL_PASSWORD }),
  });
  console.log(`register ${TEST_EMAIL}: ${reg.status} (201 = BE vừa dispatch email verify THẬT #1)`);
  if (reg.status !== 201) {
    console.log(`   body: ${await reg.text().then((t) => t.slice(0, 200))}`);
    process.exitCode = 1;
    process.exit(0);
  }
  uid = psql(`SELECT id FROM users WHERE email='${TEST_EMAIL}'`);
  const plaintext = randomBytes(32).toString("base64url");
  psql(
    `INSERT INTO email_verification_tokens (user_id, token_hash, pending_email, expires_at) VALUES ('${uid}', '${createHash("sha256").update(plaintext).digest("hex")}', NULL, now() + interval '1 hour')`,
  );
  const ver = await fetch(`${BE0}/api/v1/auth/verify-email`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ token: plaintext }),
  });
  console.log(`verify-email (qua DB token): ${ver.status} — account verified, có thể login sau reset`);
} else {
  console.log(`account đã tồn tại (id=${uid.slice(0, 8)}…) — bỏ qua register`);
}

/* ---- 3. forgot-password → email reset THẬT ---- */
const before = psql(`SELECT count(*) FROM password_reset_tokens WHERE user_id='${uid}' AND used_at IS NULL`);
const forgot = await fetch(`${BE0}/api/v1/auth/forgot-password`, {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ email: TEST_EMAIL }),
});
console.log(`forgot-password: ${forgot.status} "${(await forgot.json()).message}"`);
const after = psql(`SELECT count(*) FROM password_reset_tokens WHERE user_id='${uid}' AND used_at IS NULL`);
const ttl = psql(`SELECT date_trunc('minute', max(expires_at) - now()) FROM password_reset_tokens WHERE user_id='${uid}' AND used_at IS NULL`);
console.log(`reset tokens chưa dùng: ${before} → ${after} (+${Number(after) - Number(before)}), TTL mới nhất ~${ttl}`);

console.log("\n==== VIỆC CẦN LÀM BẰNG TAY (bước spec F04-C6) ====");
console.log(`1. Mở hộp thư ${TEST_EMAIL} — tìm email "[ReadHead] Đặt lại mật khẩu" (from ${from}).`);
console.log("2. Bấm link reset (hết hạn sau 30 phút, trỏ về portal /reset-password?token=…).");
console.log("3. Đặt mật khẩu mới → login lại bằng mật khẩu mới.");
console.log("   Báo lại khi xong — tôi sẽ xác minh used_at trong DB + login thật.");
