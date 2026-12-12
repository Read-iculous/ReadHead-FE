// File 07 bổ sung — BYOK built-in provider với KEY GEMINI THẬT.
// Chạy: $env:RH_GEMINI_TEST_KEY="<key>"; node scripts/probe-f07-real-gemini.mjs
// Key KHÔNG được hardcode — đọc từ env, account dùng một lần rồi xóa (cascade key).
// Phủ: F02-C1 (built-in + key thật), F03-C4 (revalidate thật), stream thật
// qua /ai/stream (nền cho group 2 — extension), F02-C10 (model lạ → 502, không whitelist error).
import { chromium } from "playwright";
import { execSync } from "node:child_process";
import { randomBytes, createHash } from "node:crypto";

const KEY = process.env.RH_GEMINI_TEST_KEY;
if (!KEY) {
  console.error("Thiếu env RH_GEMINI_TEST_KEY — bỏ qua probe key thật.");
  process.exit(2);
}
const MODEL = process.env.RH_GEMINI_TEST_MODEL || "gemini-3.1-flash-lite-preview";
const PORTAL = "http://localhost:5174";
const API = "http://localhost:8000/api/v1";
const TS = Date.now();
const ACC = { email: `f07-real-${TS}@readhead.test`, password: "F07#Real2026", name: "F07 Real" };

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function psql(sql) {
  const oneLine = sql.replace(/\r?\n/g, " ");
  return execSync(`docker exec readhead_postgres psql -U readhead_user -d readhead_db -t -A -c "${oneLine.replace(/"/g, '\\"')}"`, { encoding: "utf8" }).trim();
}
async function api(method, path, body, token) {
  const res = await fetch(`${API}${path}`, {
    method,
    headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return res;
}
let pass = 0, fail = 0;
function check(name, ok, detail = "") {
  console.log(`${ok ? "✅" : "❌"} ${name}${detail ? ` — ${detail}` : ""}`);
  ok ? pass++ : fail++;
}

async function makeVerifiedAccount(creds) {
  const reg = await api("POST", "/auth/register", { email: creds.email, password: creds.password, full_name: creds.name });
  if (reg.status !== 201) throw new Error(`register failed: ${reg.status}`);
  const uid = psql(`SELECT id FROM users WHERE email='${creds.email}'`);
  const plaintext = randomBytes(32).toString("base64url");
  psql(`INSERT INTO email_verification_tokens (user_id, token_hash, pending_email, expires_at) VALUES ('${uid}', '${createHash("sha256").update(plaintext).digest("hex")}', NULL, now() + interval '1 hour')`);
  await api("POST", "/auth/verify-email", { token: plaintext });
  return uid;
}

const UID = await makeVerifiedAccount(ACC);
const login = await api("POST", "/auth/login", { email: ACC.email, password: ACC.password });
const TOKEN = (await login.json()).data.access_token;

const browser = await chromium.launch({ headless: false, slowMo: 15 });
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const page = await ctx.newPage();
const errors = [];
page.on("pageerror", (err) => errors.push(String(err)));
// key thật không được xuất hiện trong console
const consoleTexts = [];
page.on("console", (msg) => consoleTexts.push(msg.text()));

async function gotoSettings() {
  for (let i = 0; i < 3; i++) {
    try {
      await page.goto(`${PORTAL}/settings`);
      await page.waitForSelector("[data-rh-settings]", { timeout: 15000 });
      await sleep(800);
      return;
    } catch {
      await sleep(8000);
    }
  }
  throw new Error("settings never ready");
}

await page.goto(`${PORTAL}/login`);
await page.getByLabel(/Email/i).fill(ACC.email);
await page.locator("#login-password").fill(ACC.password);
await page.getByRole("button", { name: /Đăng nhập/i }).click();
await page.waitForURL((u) => !String(u).includes("/login"), { timeout: 20000 });
await gotoSettings();
const byok = page.locator("[data-rh-byok]");

/* ===== F02-C1 (built-in, key thật): save qua UI → Google validate thật ===== */
{
  await byok.getByLabel("Nhà cung cấp").selectOption("gemini");
  await byok.getByLabel("API key", { exact: true }).fill(`  ${KEY}  `); // trim path luôn chạy
  await byok.getByLabel("Đặt làm key mặc định").setChecked(true);
  await byok.getByRole("button", { name: "Lưu key" }).click();
  await page.getByText("Đã lưu API key").waitFor({ timeout: 30000 }).catch(() => null);
  await sleep(800);
  const badge = await page.locator('[data-rh-key-row="gemini"]').getByText("Đang dùng").isVisible().catch(() => false);
  const hint = await page.locator('[data-rh-key-row="gemini"] code').innerText().catch(() => "?");
  const dbCount = psql(`SELECT COUNT(*) FROM user_api_keys WHERE user_id='${UID}' AND provider='gemini'`);
  check("F02-C1 bổ sung: key GEMINI THẬT lưu qua UI (validate_key gọi Google thật) → badge 'Đang dùng'", badge && dbCount === "1", `badge=${badge}, db=${dbCount}, hint="${hint}"`);
  const leakedInDom = (await page.content()).includes(KEY);
  check("F01-C1 bổ sung: key thật không bao giờ hiện đủ trong DOM", !leakedInDom, `leaked=${leakedInDom}`);
}

/* ===== F03-C4 (thật): psql stale → Xác thực lại qua Google thật ===== */
{
  psql(`UPDATE user_api_keys SET last_validated_at = NULL WHERE user_id='${UID}' AND provider='gemini'`);
  await page.reload();
  await byok.waitFor({ timeout: 15000 });
  await page.locator('[data-rh-key-row="gemini"]').waitFor({ timeout: 15000 });
  const badge = await page.locator('[data-rh-key-row="gemini"]').getByText("Chưa xác thực gần đây").isVisible().catch(() => false);
  await page.locator('[data-rh-key-row="gemini"]').getByRole("button", { name: "Xác thực lại" }).click();
  await page.getByText("Đã xác thực lại key").waitFor({ timeout: 30000 }).catch(() => null);
  await sleep(1000);
  const badgeGone = !(await page.locator('[data-rh-key-row="gemini"]').getByText("Chưa xác thực gần đây").isVisible().catch(() => false));
  check("F03-C4 bổ sung: Re-validate key thật qua Google → badge stale mất", badge && badgeGone, `badgeBefore=${badge}, badgeGone=${badgeGone}`);
}

/* ===== Stream thật qua BE (/ai/stream) — nền cho group 2 ===== */
/** Parse SSE chuẩn: frame = event: <name>\n data: <json>; heartbeat ": hb". */
function parseSse(raw) {
  const events = [];
  for (const frame of raw.split("\n\n")) {
    const name = /^event: (.+)$/m.exec(frame)?.[1];
    if (!name) continue;
    const dataRaw = /^data: (.+)$/m.exec(frame)?.[1];
    let data = null;
    try {
      data = dataRaw ? JSON.parse(dataRaw) : null;
    } catch {
      data = { raw: dataRaw };
    }
    events.push({ name, data });
  }
  return events;
}
{
  const res = await fetch(`${API}/ai/stream`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${TOKEN}` },
    body: JSON.stringify({
      task: "chat",
      provider: "gemini",
      model: MODEL,
      page_url: "https://example.com/readhead-validation",
      tab_id: 1,
      user_prompt: "Reply with exactly one word: pong",
      selected_text: "",
      page_content: "",
    }),
  });
  const raw = await res.text();
  const events = parseSse(raw);
  const text = events
    .filter((e) => e.name === "token" && typeof e.data?.content === "string")
    .map((e) => e.data.content)
    .join("");
  const sawStart = events.some((e) => e.name === "start" && !!e.data?.conversation_id);
  const sawDone = events.some((e) => e.name === "done");
  check(`F02-C1/stream: /ai/stream với model thật (${MODEL}) → SSE start→token→done trả nội dung thật`, res.status === 200 && sawStart && sawDone && /pong/i.test(text), `status=${res.status}, events=${events.map((e) => e.name).join(",")}, text="${text.slice(0, 60)}"`);
  const leakedInSse = raw.includes(KEY);
  check("SEC bổ sung: SSE stream không bao giờ chứa key", !leakedInSse, `leaked=${leakedInSse}`);
}

/* ===== F02-C10 (phần stream): model không tồn tại → event error UPSTREAM_AI_ERROR trong stream ===== */
{
  const res = await fetch(`${API}/ai/stream`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${TOKEN}` },
    body: JSON.stringify({
      task: "chat",
      provider: "gemini",
      model: "totally-made-up-model-9x",
      page_url: "https://example.com/readhead-validation",
      tab_id: 1,
      user_prompt: "pong?",
      selected_text: "",
      page_content: "",
    }),
  });
  const raw = await res.text();
  const events = parseSse(raw);
  const err = events.find((e) => e.name === "error");
  const code = err?.data?.code;
  const detail = String(err?.data?.detail ?? "");
  const clean = !/googleapis|AQ\.|api[_ ]?key/i.test(detail); // không leak endpoint/key Google
  check("F02-C10 bổ sung: stream model tự chế → event error UPSTREAM_AI_ERROR, detail không leak Google", res.status === 200 && code === "UPSTREAM_AI_ERROR" && clean, `status=${res.status}, code=${code}, detail="${detail.slice(0, 80)}"`);
}

/* ===== console không leak key ===== */
{
  const leaked = consoleTexts.filter((t) => t.includes(KEY));
  check("F02-C6 bổ sung: console không có key thật", leaked.length === 0, `msgs=${consoleTexts.length}, leaked=${leaked.length}`);
}

psql(`DELETE FROM users WHERE email='${ACC.email}'`);
console.log("[cleanup] account + key thật đã xóa khỏi DB");
await ctx.close();
await browser.close();
console.log(`\n=== F07 real-gemini: ${pass} PASS / ${fail} FAIL ===`);
process.exit(fail > 0 ? 1 : 0);
