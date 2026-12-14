// F01 · Điều hướng theo vai trò — Trang chủ = Help Center (/)
// Real-stack headed Chromium: portal :5174 + BE :8000.
// Cases: C1 reader→/ · C2 admin→/admin · C3 unauth→/ bị chặn · C4 revoke giữa phiên
//        C5 refresh giữ trạng thái · C6 deep-link bài hướng dẫn (share URL format).
import { chromium } from "playwright";
import { execSync } from "node:child_process";

const PORTAL = "http://localhost:5174";
const READER = { email: "reader@readhead.test", password: "User#2026Test" };
const ADMIN = { email: "admin@readhead.test", password: "Admin#2026Test" };

let pass = 0, fail = 0;
function check(name, ok, detail = "") {
  const mark = ok ? "✅" : "❌";
  console.log(`${mark} ${name}${detail ? ` — ${detail}` : ""}`);
  ok ? pass++ : fail++;
}

const psql = (sql) =>
  execSync(
    `docker exec readhead_postgres psql -U readhead_user -d readhead_db -t -A -c "${sql}"`,
    { encoding: "utf8" },
  ).trim();

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function login(page, creds) {
  await page.goto(`${PORTAL}/login`);
  await page.getByLabel(/Email/i).fill(creds.email);
  await page.locator("#login-password").fill(creds.password);
  await page.getByRole("button", { name: /Đăng nhập/i }).click();
  await page.waitForURL((u) => !String(u).includes("/login"), { timeout: 15000 });
}

const browser = await chromium.launch({ headless: false, slowMo: 120 });

// ---------- C1: reader → / ----------
{
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  await login(page, READER);
  await sleep(800);
  const url = new URL(page.url());
  const homeVisible = await page.getByText("Trung tâm trợ giúp ReadHead").first().isVisible().catch(() => false);
  check("C1 reader login → Trang chủ /", url.pathname === "/" && homeVisible, `url=${page.url()}`);
  await ctx.close();
  await sleep(3000);
}

// ---------- C2: admin → /admin ----------
{
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  await login(page, ADMIN);
  await sleep(800);
  const url = new URL(page.url());
  const onAdmin = url.pathname.startsWith("/admin");
  check("C2 admin login → /admin (không phải Trang chủ)", onAdmin, `url=${page.url()}`);
  await ctx.close();
  await sleep(3000);
}

// ---------- C3: chưa đăng nhập gõ tay / ----------
{
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  await page.goto(`${PORTAL}/`);
  await page.waitForURL((u) => String(u).includes("/login"), { timeout: 10000 });
  await sleep(500);
  const loginForm = await page.getByLabel(/Email/i).isVisible().catch(() => false);
  const leaked = await page.getByText("Trung tâm trợ giúp ReadHead").first().isVisible().catch(() => false);
  check("C3 unauth gõ tay / → đá về login, không lộ nội dung", loginForm && !leaked, `url=${page.url()}`);
  await ctx.close();
}

// ---------- C4: admin bị thu hồi quyền giữa phiên ----------
{
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  await login(page, ADMIN);
  await page.goto(`${PORTAL}/`);
  await sleep(600);
  const homeOk = await page.getByText("Trung tâm trợ giúp ReadHead").first().isVisible().catch(() => false);

  psql("UPDATE users SET role='user' WHERE email='admin@readhead.test'");
  await page.reload();
  await sleep(800);
  const homeStillOk = await page.getByText("Trung tâm trợ giúp ReadHead").first().isVisible().catch(() => false);

  await page.goto(`${PORTAL}/admin/telemetry`);
  await sleep(1500);
  const revokedToast = await page.getByText("Your admin access was revoked").first().isVisible().catch(() => false);
  const bounced = !new URL(page.url()).pathname.startsWith("/admin");
  check(
    "C4 revoke giữa phiên: trang chủ sống + thao tác admin báo không đủ quyền",
    homeOk && homeStillOk && (revokedToast || bounced),
    `home=${homeOk}/${homeStillOk} toast=${revokedToast} url=${page.url()}`,
  );

  psql("UPDATE users SET role='admin' WHERE email='admin@readhead.test'");
  await ctx.close();
  await sleep(2500);
}

// ---------- C5: refresh trang chủ ----------
{
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  await login(page, READER);
  await sleep(600);
  for (let i = 0; i < 2; i++) {
    await page.reload();
    await sleep(900);
  }
  const url = new URL(page.url());
  const stillHome = await page.getByText("Trung tâm trợ giúp ReadHead").first().isVisible().catch(() => false);
  check("C5 refresh ×2 → vẫn /, không redirect loop", url.pathname === "/" && stillHome, `url=${page.url()}`);
  await ctx.close();
  await sleep(2500);
}

// ---------- C6: deep-link bài hướng dẫn ----------
{
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  await login(page, READER);

  const targets = [
    { path: "/docs/installation", mustContain: /Cài đặt/i },
    { path: "/docs/byok-setup", mustContain: /API key|BYOK/i },
    { path: "/docs/accessibility", mustContain: /Trợ năng|accessibility/i },
    { path: "/docs/troubleshooting", mustContain: /Sự cố|Khắc phục|troubleshoot/i },
  ];
  const results = [];
  for (const t of targets) {
    await page.goto(`${PORTAL}${t.path}`);
    await sleep(700);
    const body = await page.locator("main, body").first().innerText();
    const ok = t.mustContain.test(body) && !body.includes("Không tìm thấy");
    results.push(`${t.path}:${ok ? "ok" : "MISS"}`);
    await sleep(300);
  }
  // /docs index
  await page.goto(`${PORTAL}/docs`);
  await sleep(700);
  const indexOk = await page.getByText(/Tài liệu|hướng dẫn/i).first().isVisible().catch(() => false);
  results.push(`/docs(index):${indexOk ? "ok" : "MISS"}`);

  // deep link khi CHƯA đăng nhập → /docs là public static docs (FE-22): mở được thẳng bài
  const ctx2 = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const p2 = await ctx2.newPage();
  await p2.goto(`${PORTAL}/docs/byok-setup`);
  await p2.waitForLoadState("load");
  await sleep(700);
  const unauthUrl = new URL(p2.url()).pathname;
  const unauthBody = await p2.locator("main, body").first().innerText();
  const articleOpen = unauthUrl === "/docs/byok-setup" && /API key|BYOK/i.test(unauthBody);
  results.push(`unauth-deeplink:${articleOpen ? "ok" : "MISS"}`);
  await ctx2.close();

  check("C6 deep-link bài hướng dẫn mở đúng bài (4 bài + index + unauth roundtrip)", results.every((r) => r.endsWith("ok")), results.join(" · "));

  await ctx.close();
}

await browser.close();
console.log(`\n=== F01 probe: ${pass} PASS / ${fail} FAIL ===`);
process.exit(fail ? 1 : 0);
