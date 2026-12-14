// F02 · Nội dung hướng dẫn tính năng & cấu hình — Trang chủ = Help Center (/)
// Real-stack headed Chromium: portal :5174.
// C1: danh sách tính năng spec có mục hướng dẫn riêng? · C2: 4 mục cấu hình
// C3: ảnh không vỡ, không nặng · C4: audit các bước BYOK trên sản phẩm thật
// C5: i18n vi/en của hướng dẫn
import { chromium } from "playwright";

const PORTAL = "http://localhost:5174";
const READER = { email: "reader@readhead.test", password: "User#2026Test" };

let pass = 0, fail = 0;
function check(name, ok, detail = "") {
  const mark = ok ? "✅" : "❌";
  console.log(`${mark} ${name}${detail ? ` — ${detail}` : ""}`);
  ok ? pass++ : fail++;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const browser = await chromium.launch({ headless: false, slowMo: 100 });
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const page = await ctx.newPage();

// login reader
await page.goto(`${PORTAL}/login`);
await page.getByLabel(/Email/i).fill(READER.email);
await page.locator("#login-password").fill(READER.password);
await page.getByRole("button", { name: /Đăng nhập/i }).click();
await page.waitForURL((u) => !String(u).includes("/login"), { timeout: 15000 });
await sleep(800);

// ---------- C1: guidance cards trên trang chủ + phủ tính năng spec ----------
const homeText = await page.locator("body").innerText();
const homeNavLinksSaved = await page.locator("a[href^='/docs']").evaluateAll((els) => els.map((e) => e.getAttribute("href")));
const cardLinks = [...new Set(homeNavLinksSaved)];
console.log("[cards] links từ trang chủ:", cardLinks.join(", "));

const FEATURES = [
  { key: "bubble 5 nút", re: /bubble/i },
  { key: "highlight", re: /highlight/i },
  { key: "hint chips", re: /hint|chip gợi ý/i },
  { key: "chat 2 chế độ", re: /chat/i },
  { key: "quiz", re: /quiz/i },
  { key: "gaze", re: /gaze/i },
  { key: "dwell", re: /dwell/i },
];

// quét TOÀN BỘ nội dung docs (bundle theo build) — điều hướng SPA trong DocsLayout
// (full-reload mỗi trang sẽ đốt refresh + /users/me ×2 → dễ chạm rate-limit per-IP)
const docsText = {};
await page.goto(`${PORTAL}/docs`);
await sleep(800);
const DOC_PATHS = ["/docs/installation", "/docs/byok-setup", "/docs/accessibility", "/docs/troubleshooting", "/docs/using-extension"];
for (const path of DOC_PATHS) {
  await page.locator(`a[href='${path}']`).first().click();
  await sleep(600);
  docsText[path] = await page.locator("body").innerText();
}
docsText["/docs"] = docsText["/docs"] ?? "";
const allDocs = Object.values(docsText).join("\n");
const missing = FEATURES.filter((f) => !f.re.test(allDocs)).map((f) => f.key);
check(
  "C1 mỗi tính năng spec có mục hướng dẫn riêng",
  missing.length === 0,
  missing.length ? `THIẾU mục riêng cho: ${missing.join(", ")}` : "đủ 7/7",
);

// ---------- C2: 4 mục cấu hình ----------
const c2checks = {
  "cài extension": /Cài đặt extension|Load unpacked|Các bước cài đặt/i.test(allDocs),
  "BYOK": /API key của riêng|Google AI Studio|OpenAI Platform|Anthropic Console/i.test(allDocs),
  "kết nối extension ↔ portal": /Kết nối với extension|kết nối hồ sơ|X-User-ID/i.test(homeText + allDocs),
  "privacy/blacklist": /Privacy Mode|Domain blacklist/i.test(allDocs),
};
const c2missing = Object.entries(c2checks).filter(([, ok]) => !ok).map(([k]) => k);
check("C2 đủ 4 mục cấu hình", c2missing.length === 0, c2missing.length ? `thiếu: ${c2missing.join(", ")}` : "đủ 4/4");

// ---------- C3: ảnh không vỡ ----------
let imgTotal = 0, broken = 0;
for (const path of Object.keys(docsText).filter((p) => p !== "/docs")) {
  await page.locator(`a[href='${path}']`).first().click();
  await sleep(600);
  const imgs = await page.locator("img").all();
  imgTotal += imgs.length;
  for (const img of imgs) {
    const natural = await img.evaluate((el) => el.naturalWidth);
    if (!natural) broken++;
  }
}
console.log(`[images] tổng <img> trong docs: ${imgTotal}, vỡ: ${broken}`);
check("C3 không có ảnh vỡ", broken === 0, `${imgTotal} ảnh kiểm tra`);

// ---------- C4: audit các bước BYOK trên sản phẩm thật ----------
// Bài BYOK nói: "Cài đặt chi tiết nằm trên web portal tại /settings" → /settings phải thật sự có chỗ cấu hình key
await page.goto(`${PORTAL}/settings`);
let hasKeyUI = false;
try {
  await page.waitForSelector("text=API keys (BYOK)", { timeout: 10000 });
  hasKeyUI = true;
} catch {
  hasKeyUI = false;
}
const settingsText = hasKeyUI ? await page.locator("body").innerText() : "";
check(
  "C4 các bước BYOK khớp sản phẩm thật (/settings có cấu hình key)",
  hasKeyUI,
  hasKeyUI ? "ByokSection thật: providers + lưu/test key" : "doc dẫn tới /settings nhưng không thấy UI key/provider",
);

// các link ngoài trong bài BYOK phải là URL thật của provider
const externalLinks = ["aistudio.google.com", "platform.openai.com", "console.anthropic.com"];
const byokHtml = await page.goto(`${PORTAL}/docs/byok-setup`).then(() => page.locator("body").innerHTML());
const linkDrops = externalLinks.filter((host) => !byokHtml.includes(host));
check("C4 link provider trong bài BYOK đúng đích", linkDrops.length === 0, linkDrops.length ? `thiếu host: ${linkDrops.join(", ")}` : "3/3 host đúng");

// ---------- C1 bổ sung: link chết trên trang chủ (SPA nav từ /docs, ít tốn auth-call) ----------
const deadLinks = [];
for (const href of [...new Set(homeNavLinksSaved)]) {
  await page.locator(`a[href='${href}']`).first().click().catch(async () => {
    await page.goto(`${PORTAL}${href}`);
  });
  await sleep(600);
  const body = await page.locator("body").innerText();
  // trang 404 của portal đánh dấu bằng h1 "404 — Không tìm thấy trang"
  if (/404|Không tìm thấy trang/i.test(body)) deadLinks.push(href);
}
check("C1/kèm: mọi link docs từ trang chủ đều tới bài thật (không link chết)", deadLinks.length === 0, deadLinks.length ? `LINK CHẾT: ${deadLinks.join(", ")}` : "5/5 link sống");

// ---------- C5: i18n vi/en của hướng dẫn ----------
await page.goto(`${PORTAL}/docs/byok-setup`);
await sleep(600);
const viHeading = await page.locator("h1").first().innerText();
const enToggle = page.getByRole("button", { name: /English/i }).first();
const hasToggle = await enToggle.isVisible().catch(() => false);
let enHeading = viHeading;
if (hasToggle) {
  await enToggle.click();
  await sleep(500);
  enHeading = await page.locator("h1").first().innerText();
}
console.log(`[i18n] vi="${viHeading}" → en="${enHeading}" (toggle=${hasToggle})`);
const translated = hasToggle && viHeading !== enHeading;
check("C5 hướng dẫn có bản dịch vi/en", translated, translated ? "nút English đổi nội dung thật" : hasToggle ? "toggle có nhưng không đổi nội dung" : "không có toggle ngôn ngữ trên /docs");
// trang chủ có toggle không?
await page.goto(`${PORTAL}/`);
await sleep(600);
const homeToggle = await page.getByRole("button", { name: /^EN$|^en$/i }).first().isVisible().catch(() => false);
console.log(`[i18n] trang chủ có toggle ngôn ngữ: ${homeToggle}`);

await browser.close();
console.log(`\n=== F02 probe: ${pass} PASS / ${fail} FAIL ===`);
process.exit(fail ? 1 : 0);
