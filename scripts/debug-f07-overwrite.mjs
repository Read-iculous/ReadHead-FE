// Debug F02-C5 — overwrite dialog không mở trong real browser?
// Tạo key #1 qua API, rồi lưu key #2 qua UI, quan sát dialog + network.
import { chromium } from "playwright";
import { createServer } from "node:http";
import { execSync } from "node:child_process";
import { randomBytes, createHash } from "node:crypto";

const PORTAL = "http://localhost:5174";
const API = "http://localhost:8000/api/v1";
const TS = Date.now();
const ACC = { email: `f07dbg-${TS}@readhead.test`, password: "F07#Dbg2026", name: "F07 Dbg" };
const MOCK_PORT = 18556;
const MOCK_BASE = "http://192.168.1.5:18556/v1";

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

const mockServer = createServer((req, res) => {
  let body = "";
  req.on("data", (d) => (body += d));
  req.on("end", () => {
    if (req.url.includes("/chat/completions")) {
      res.writeHead(200, { "Content-Type": "text/event-stream" });
      const base = { id: "c1", object: "chat.completion.chunk", created: 1, model: "m" };
      res.write(`data: ${JSON.stringify({ ...base, choices: [{ index: 0, delta: { role: "assistant", content: "pong" } }] })}\n\n`);
      res.write(`data: ${JSON.stringify({ ...base, choices: [{ index: 0, delta: {}, finish_reason: "stop" }] })}\n\n`);
      res.write(`data: ${JSON.stringify({ ...base, choices: [], usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } })}\n\n`);
      res.write("data: [DONE]\n\n");
      res.end();
      return;
    }
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ object: "list", data: [{ id: "mock-model", object: "model" }] }));
  });
});
await new Promise((r) => mockServer.listen(MOCK_PORT, "0.0.0.0", r));

// account
await api("POST", "/auth/register", { email: ACC.email, password: ACC.password, full_name: ACC.name });
const uid = psql(`SELECT id FROM users WHERE email='${ACC.email}'`);
const plaintext = randomBytes(32).toString("base64url");
psql(`INSERT INTO email_verification_tokens (user_id, token_hash, pending_email, expires_at) VALUES ('${uid}', '${createHash("sha256").update(plaintext).digest("hex")}', NULL, now() + interval '1 hour')`);
await api("POST", "/auth/verify-email", { token: plaintext });
const loginRes = await api("POST", "/auth/login", { email: ACC.email, password: ACC.password });
const TOKEN = (await loginRes.json()).data.access_token;
// key #1 qua API
const store = await api("POST", "/api-keys", { provider: "custom", api_key: "sk-first-key", base_url: MOCK_BASE, model: "mock-model" }, TOKEN);
console.log(`[setup] store key#1 status=${store.status}`);

const browser = await chromium.launch({ headless: false, slowMo: 10 });
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const page = await ctx.newPage();
page.on("pageerror", (err) => console.log(`[pageerror] ${String(err).slice(0, 200)}`));
page.on("console", (msg) => console.log(`[console.${msg.type()}] ${msg.text().slice(0, 300)}`));
page.on("request", (req) => {
  const u = req.url();
  if (u.includes("/api-keys")) console.log(`[req] ${req.method()} ${u.replace("http://localhost:8000", "")}`);
});
page.on("response", async (res) => {
  const u = res.url();
  if (u.includes("/api-keys") && res.request().method() === "GET") {
    const body = await res.text().catch(() => "?");
    console.log(`[res GET /api-keys ${res.status()}] ${body.slice(0, 260)}`);
  }
});

await page.goto(`${PORTAL}/login`);
await page.getByLabel(/Email/i).fill(ACC.email);
await page.locator("#login-password").fill(ACC.password);
await page.getByRole("button", { name: /Đăng nhập/i }).click();
await page.waitForURL((u) => !String(u).includes("/login"), { timeout: 15000 });
await page.goto(`${PORTAL}/settings`);
await page.waitForSelector('[data-rh-settings]', { timeout: 15000 });
await page.locator('[data-rh-key-row="custom"]').waitFor({ timeout: 15000 });
await sleep(1000);
console.log("[state] row #1 visible, form sẵn sàng");

// điền key #2 rồi submit
const byok = page.locator("[data-rh-byok]");
await byok.getByLabel("Nhà cung cấp").selectOption("custom");
await byok.getByLabel("API key", { exact: true }).fill("sk-second-key");
await byok.getByLabel(/Base URL/).fill(MOCK_BASE);
await byok.getByLabel(/Model/).fill("mock-model");

console.log("[action] click Lưu key…");
await byok.getByRole("button", { name: "Lưu key" }).click();
for (let i = 0; i < 20; i++) {
  const dialogCount = await page.locator('[role="dialog"]').count();
  const dlgTexts = dialogCount
    ? (await page.locator('[role="dialog"]').allInnerTexts()).map((t) => t.replace(/\s+/g, " ").slice(0, 80))
    : [];
  const titleVisible = await page.getByText("Ghi đè key hiện có?").isVisible().catch(() => false);
  console.log(`[poll ${i}] dialogs=${dialogCount}, title=${titleVisible}, texts=${JSON.stringify(dlgTexts)}`);
  if (titleVisible) break;
  await sleep(300);
}
await page.screenshot({ path: ".test-reports/dbg-overwrite.png", fullPage: true });
console.log("[done] screenshot .test-reports/dbg-overwrite.png");

psql(`DELETE FROM users WHERE email='${ACC.email}'`);
await browser.close();
mockServer.close();
process.exit(0);
