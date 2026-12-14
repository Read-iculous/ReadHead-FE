// F04 · Bản hướng dẫn offline & banner lệch phiên bản + F06 · Privacy FAQ
// Real-stack headed Chromium:
//  - production build preview :4174 (public /docs) cho C1 offline-refresh trung thực
//  - dev portal :5174 (auth) cho C2–C6, F06
// Lưu ý vận hành: /users/me thuộc bucket API 12/phút → ma trận banner dùng SPA
// navigation (pushState + popstate, không reload) để không đốt quota auth.
import { chromium } from "playwright";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const PORTAL = "http://localhost:5174";
const PREVIEW = "http://localhost:4174";
const EXT_PATH = "C:/Users/Asus/Desktop/ReadHead/ReadHead-FE/dist-extension";
const READER = { email: "reader@readhead.test", password: "User#2026Test" };

let pass = 0, fail = 0;
function check(name, ok, detail = "") {
  const mark = ok ? "✅" : "❌";
  console.log(`${mark} ${name}${detail ? ` — ${detail}` : ""}`);
  ok ? pass++ : fail++;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const BANNER = /phiên bản cũ|previous version/i;

const browser = await chromium.launch({ headless: false, slowMo: 80 });

/* ================= C1: offline — production build (trung thực nhất) ================= */
{
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await page.goto(`${PREVIEW}/docs`);
  await sleep(900);
  const onlineBody = await page.locator("body").innerText();
  const loadedOnline = /Cài đặt extension|BYOK|Sử dụng extension/i.test(onlineBody);

  // chờ service worker (F-L13) kiểm soát trang
  const swReady = await page
    .evaluate(() =>
      navigator.serviceWorker?.ready.then((reg) => Boolean(reg.active)).catch(() => false),
    )
    .catch(() => false);
  // lần tải online thứ 2 nằm dưới sự kiểm soát của SW → assets vào runtime cache
  await page.reload({ timeout: 15000 });
  await sleep(1000);

  // offline + full reload: SW phục vụ shell + assets từ cache
  await ctx.setOffline(true);
  await sleep(300);
  let reloadRendered = false;
  let reloadError = "";
  try {
    await page.reload({ timeout: 10000 });
    await sleep(1200);
    reloadRendered = /Cài đặt extension|BYOK|Sử dụng extension/i.test(await page.locator("body").innerText());
  } catch (e) {
    reloadError = String(e).slice(0, 60);
  }
  // offline + SPA: điều hướng 5/5 bài, không link chết
  let deadLinksOffline = 0;
  const paths = ["installation", "byok-setup", "accessibility", "troubleshooting", "using-extension"];
  for (const p of paths) {
    try {
      await page.locator(`a[href='/docs/${p}']`).first().click({ timeout: 4000 });
      await sleep(400);
      const h1 = await page.locator("h1").count();
      const body = h1 ? "" : await page.locator("body").innerText();
      if (!h1 && (/404/i.test(body) || body.trim().length < 60)) deadLinksOffline++;
    } catch {
      deadLinksOffline++;
    }
  }
  await ctx.setOffline(false);

  check("C1 production build: /docs tải online được (điều kiện tiên quyết)", loadedOnline);
  check("C1 service worker (F-L13) đăng ký và kiểm soát trang", Boolean(swReady));
  check(
    "C1 offline + full-reload: shell + docs render từ cache (F-L13 fix)",
    reloadRendered,
    reloadError ? `reload lỗi: ${reloadError}` : "render OK từ SW cache",
  );
  check(
    "C1 offline + SPA đã tải: điều hướng 5/5 bài, không link chết (docs bundle trong bộ nhớ)",
    deadLinksOffline === 0,
    `dead=${deadLinksOffline}`,
  );
  await ctx.close();
}

/* ================= dev portal :5174 — login ================= */
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const page = await ctx.newPage();
await page.goto(`${PORTAL}/login`);
await page.getByLabel(/Email/i).fill(READER.email);
await page.locator("#login-password").fill(READER.password);
await page.getByRole("button", { name: /Đăng nhập/i }).click();
await page.waitForURL((u) => !String(u).includes("/login"), { timeout: 15000 });
await page.waitForSelector("text=Trung tâm trợ giúp ReadHead", { timeout: 12000 });

/** SPA navigation tới URL mới (không reload → không đốt quota /users/me) */
async function spaNav(url) {
  await page.evaluate((u) => {
    window.history.pushState({}, "", u);
    window.dispatchEvent(new PopStateEvent("popstate"));
  }, url);
  await sleep(500);
}

/** full reload + chờ boot xong */
async function reloadHome(url) {
  await page.goto(url);
  await page.waitForSelector("text=Trung tâm trợ giúp ReadHead", { timeout: 15000 });
  await sleep(400);
}

const bannerVisible = () => page.getByText(BANNER).first().isVisible().catch(() => false);

/* ================= C2: không tải từ CDN ngoài ================= */
{
  const urls = [];
  const onReq = (r) => urls.push(r.url());
  ctx.on("request", onReq);
  await reloadHome(`${PORTAL}/`);
  await page.goto(`${PORTAL}/docs/byok-setup`);
  await sleep(800);
  ctx.off("request", onReq);

  const external = urls.filter((u) => /^https?:\/\//.test(u) && !u.includes("localhost:5174") && !u.includes("localhost:8000") && !u.includes("127.0.0.1"));
  check("C2 mọi tài nguyên trang chủ + docs từ origin local (không CDN ngoài)", external.length === 0, `${urls.length} request, external=${external.length}${external.length ? " → " + external.slice(0, 3).join(", ") : ""}`);
}

/* ================= C3: banner lệch PHIÊN BẢN LỚN + dismiss (reload thật) ================= */
{
  await reloadHome(`${PORTAL}/?ext_version=1.0.0`);
  const banner = page.getByText(BANNER).first();
  const shown = await banner.isVisible().catch(() => false);
  const dismissBtn = page.getByRole("button", { name: /Đã hiểu|Got it/i }).first();
  const dismissable = await dismissBtn.isVisible().catch(() => false);
  check("C3 extension major mới hơn (1.0.0 vs docs 0.1) → banner hiện", shown);
  if (dismissable) {
    await dismissBtn.click();
    await sleep(500);
    const gone = !(await banner.isVisible().catch(() => false));
    const param = new URL(page.url()).searchParams.get("drift_dismissed");
    check("C3 banner dismiss được (drift_dismissed=1 vào URL)", gone && param === "1", `param=${param}`);
  } else {
    check("C3 banner dismiss được", false, "không thấy nút dismiss");
  }
}

/* ================= C4: minor/patch KHÔNG banner (SPA nav) ================= */
{
  let leaked = [];
  for (const v of ["0.2.0", "0.1.9", "garbage"]) {
    await spaNav(`/?ext_version=${v}`);
    if (await bannerVisible()) leaked.push(v);
  }
  await spaNav("/");
  if (await bannerVisible()) leaked.push("(none)");
  check("C4 minor/patch/không-param → KHÔNG banner", leaked.length === 0, leaked.length ? `lộ banner ở: ${leaked.join(", ")}` : "0.2.0, 0.1.9, garbage, none đều sạch");
}

/* ================= C5: dismiss persist qua reload (F-L11 + F04-C5 sessionStorage) ================= */
{
  await reloadHome(`${PORTAL}/?ext_version=1.0.0&drift_dismissed=1`);
  const hiddenAfterReload = !(await bannerVisible());
  check("C5 dismiss → reload cùng URL (còn param): banner KHÔNG quay lại", hiddenAfterReload, "F-L11: HomePage đọc param như DocsLayout");

  // F04-C5 chốt: dismissal nhớ theo PHIÊN (sessionStorage theo version) —
  // deep-link mới trong cùng phiên/cùng version cũng không nhắc lại
  await reloadHome(`${PORTAL}/`);
  const hiddenInSession = !(await bannerVisible());
  check("C5 dismissal nhớ theo phiên: deep-link mới (không param) cùng version → KHÔNG nhắc lại", hiddenInSession, "sessionStorage theo version — yêu cầu owner đã duyệt");
}

/* ================= C6: ma trận chênh phiên bản (SPA nav) ================= */
{
  // C3/C5 đã dismiss 1.0.0 trong phiên này → xoá sessionStorage để đo logic thuần
  await page.evaluate(() => sessionStorage.clear());
  const matrix = [
    { v: "1.0.0", expect: true },
    { v: "2.5.1", expect: true },
    { v: "0.2.0", expect: false },
    { v: "0.1.99", expect: false },
    { v: "0.1.0", expect: false },
  ];
  const wrong = [];
  for (const m of matrix) {
    await spaNav(`/?ext_version=${m.v}`);
    const shown = await bannerVisible();
    if (shown !== m.expect) wrong.push(`${m.v}(hiện=${shown})`);
  }
  check("C6 banner đúng logic MAJOR-only trên toàn ma trận", wrong.length === 0, wrong.length ? wrong.join(", ") : "5/5 đúng (khớp unit test isMajorDrift)");
}

/* ================= F06: Privacy FAQ ================= */
{
  await spaNav("/");
  const home = await page.locator("body").innerText();
  const disclosure = home.includes("Nội dung bạn chủ động copy ra ngoài extension nằm ngoài tầm bảo vệ của ReadHead");
  check("F06-C1 FAQ có câu copy-ra-ngoài-tầm-bảo-vệ trên trang chủ", disclosure);

  const privacyLink = page.locator("a", { hasText: /tài liệu quyền riêng tư/i }).first();
  const href = await privacyLink.getAttribute("href").catch(() => null);
  await privacyLink.click().catch(() => {});
  await sleep(700);
  const articleHasPrivacy = /Privacy Mode|Domain blacklist/i.test(await page.locator("body").innerText());
  check("F06-C1 link privacy dẫn tới mục privacy thật (hết 404)", Boolean(href?.includes("/docs/troubleshooting")) && articleHasPrivacy, `href=${href}`);

  // điều hướng SPA trong DocsLayout (không reload)
  const allDocs = [];
  for (const p of ["byok-setup", "using-extension", "troubleshooting", "accessibility"]) {
    await page.locator(`a[href='/docs/${p}']`).first().click();
    await sleep(500);
    allDocs.push(await page.locator("body").innerText());
  }
  const D = allDocs.join("\n");
  const topics = {
    "BYOK là gì": /BYOK|API key của riêng/i.test(D),
    "key được lưu thế nào": /mã hóa|encrypted|AES/i.test(D) || /Key được mã hóa trên backend/i.test(home),
    "camera gaze có upload không": /chạy ngay trên máy|không lưu video|runs locally/i.test(D),
    "Privacy Mode làm gì": /Privacy Mode.*KHÔNG được ghi|reading history is NOT logged/i.test(D),
  };
  const missing = Object.entries(topics).filter(([, ok]) => !ok).map(([k]) => k);
  check("F06-C2 FAQ phủ 4 câu hỏi thực tế của user", missing.length === 0, missing.length ? `thiếu: ${missing.join(", ")}` : "BYOK · lưu key · camera gaze · Privacy Mode đều có");
}

/* ================= F-L12 verify: extension thật gửi ext_version ================= */
{
  const userDataDir = mkdtempSync(join(tmpdir(), "opencode", "f04-ext-"));
  const extCtx = await chromium.launchPersistentContext(userDataDir, {
    headless: false,
    args: [`--disable-extensions-except=${EXT_PATH}`, `--load-extension=${EXT_PATH}`],
  });
  let sw = extCtx.serviceWorkers().find((w) => w.url().includes("service-worker-loader"));
  if (!sw) sw = await extCtx.waitForEvent("serviceworker", { timeout: 15000 });
  const extId = new URL(sw.url()).host;
  const pop = await extCtx.newPage();
  await pop.goto(`chrome-extension://${extId}/src/extension/popup/index.html`);
  await sleep(1200);
  const [portalPage] = await Promise.all([
    extCtx.waitForEvent("page", { timeout: 15000 }).catch(() => null),
    pop.getByRole("button", { name: /Đi tới trang chủ/i }).click(),
  ]);
  const url = portalPage ? portalPage.url() : "";
  const carries = /ext_version=\d+\.\d+\.\d+/.test(url);
  check(
    "F-L12 extension thật: nút 'Đi tới trang chủ' mở portal kèm ext_version (banner lệch phiên bản giờ có thể kích hoạt)",
    carries,
    url.slice(0, 80),
  );
  if (portalPage) await portalPage.close();
  await pop.close();
  await extCtx.close();
}

await ctx.close();
await browser.close();
console.log(`\n=== F04+F06 probe: ${pass} PASS / ${fail} FAIL ===`);
process.exit(fail ? 1 : 0);
