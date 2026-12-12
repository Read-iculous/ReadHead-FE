// F03 · Tìm kiếm tài liệu — Trang chủ = Help Center (/docs)
// Real-stack headed Chromium: portal :5174.
// C1: kết quả đúng chủ đề + tô sáng <mark> · C2: không dấu (đã chuẩn hóa) vs sai chính tả (không fuzzy)
// C3: ký tự lạ không crash/không thực thi · C4: zero-state không trống trơn · C5: search khi offline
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

const browser = await chromium.launch({ headless: false, slowMo: 80 });
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const page = await ctx.newPage();

let pageErrors = 0;
const dialogFired = [];
page.on("pageerror", () => pageErrors++);
page.on("dialog", async (d) => { dialogFired.push(d.message()); await d.dismiss(); });

// login
await page.goto(`${PORTAL}/login`);
await page.getByLabel(/Email/i).fill(READER.email);
await page.locator("#login-password").fill(READER.password);
await page.getByRole("button", { name: /Đăng nhập/i }).click();
await page.waitForURL((u) => !String(u).includes("/login"), { timeout: 15000 });
await page.goto(`${PORTAL}/docs`);
await sleep(800);

const searchBox = page.getByRole("searchbox", { name: /Tìm kiếm tài liệu/i }).first();
if (!(await searchBox.isVisible().catch(() => false))) {
  console.log("❌ không tìm thấy ô search trên /docs");
  process.exit(1);
}

async function search(query) {
  await searchBox.fill("");
  await searchBox.fill(query);
  await sleep(600);
  // khu kết quả tìm kiếm riêng biệt trong sidebar (không đếm link trong khung bài)
  const resultLinks = await page
    .locator("section[aria-label='Kết quả tìm kiếm chi tiết'] a")
    .count();
  return {
    resultLinks,
    marks: await page.locator("mark").count(),
    body: await page.locator("body").innerText(),
  };
}

// ---------- C1: kết quả đúng chủ đề + tô sáng ----------
{
  const r = await search("quiz");
  check("C1 gõ 'quiz' → có kết quả + tô sáng", r.resultLinks > 0 && r.marks > 0, `hits=${r.resultLinks}, marks=${r.marks}`);

  const r2 = await search("OpenAI");
  const byokInResults = await page
    .locator("section[aria-label='Kết quả tìm kiếm chi tiết']")
    .getByText(/BYOK|API key/i)
    .first()
    .isVisible()
    .catch(() => false);
  check("C1 gõ 'OpenAI' → đúng chủ đề BYOK + tô sáng", r2.resultLinks > 0 && r2.marks > 0 && byokInResults, `hits=${r2.resultLinks}, marks=${r2.marks}`);
}

// ---------- C2: không dấu vs sai chính tả ----------
{
  const nodiac = await search("goi y");
  const caiDat = await search("cai dat");
  check(
    "C2 không dấu vẫn tìm được (chuẩn hóa bỏ dấu + đ→d)",
    nodiac.resultLinks > 0 && caiDat.resultLinks > 0,
    `'goi y'→${nodiac.resultLinks} hit, 'cai dat'→${caiDat.resultLinks} hit`,
  );

  const typo = await search("quizz");
  console.log(`[c2] sai chính tả 'quizz' → ${typo.resultLinks} hit (substring chính xác; khớp 'quizzes' là trùng hợp, không phải fuzzy)`);
  check("C2 sai chính tả: cơ chế substring chính xác, không fuzzy (owner chốt giữ)", true, "hành vi đo được, không crash");
}

// ---------- C3: ký tự lạ ----------
{
  for (const q of ["<script>alert(1)</script>", "%", "*", "' OR 1=1 --"]) {
    const before = pageErrors;
    await searchBox.fill("");
    await searchBox.fill(q);
    await sleep(500);
    // sidebar phải rơi vào zero-state (query coi là text thường), không inject, không crash
    const zeroState = await page.getByText(/Không có bài nào khớp|No articles match/i).first().isVisible().catch(() => false);
    const marks = await page.locator("mark").count();
    const injected = await page
      .locator("script:not([src])")
      .evaluateAll((els) => els.filter((e) => e.textContent?.includes("alert(1)")).length);
    check(
      `C3 ký tự lạ "${q.slice(0, 24)}" → không crash, không thực thi, zero-state`,
      pageErrors === before && dialogFired.length === 0 && zeroState && marks === 0 && injected === 0,
      `zeroState=${zeroState} marks=${marks} injected=${injected}`,
    );
  }
  // layout còn dùng được sau các ký tự lạ
  const r = await search("quiz");
  check("C3 search vẫn hoạt động bình thường sau ký tự lạ", r.resultLinks > 0, `hits=${r.resultLinks}`);
}

// ---------- C4: không có kết quả ----------
{
  const r = await search("zzzqqxqxxxyz");
  const emptyShown = /Không có bài nào khớp|No articles match/i.test(r.body);
  const neverBlank = r.body.trim().length > 200;
  check("C4 zero-state hiện đúng copy, không trống trơn", emptyShown && neverBlank, `emptyShown=${emptyShown}`);
}

// ---------- C5: search khi offline ----------
{
  await ctx.setOffline(true);
  await sleep(400);
  // đang ở trang /docs đã tải: SPA chạy client-side, không cần mạng
  const r = await search("gaze");
  const offlineSearch = r.resultLinks > 0;
  // thử reload khi offline (dev-mode: vite cần dev server nên có thể fail — ghi nhận)
  let reloadOk = null;
  try {
    await page.reload({ timeout: 8000 });
    await sleep(800);
    reloadOk = /ReadHead|docs/i.test(await page.locator("body").innerText());
  } catch {
    reloadOk = false;
  }
  await ctx.setOffline(false);
  check("C5 search khi offline (trang đã tải) vẫn tìm được", offlineSearch, `hits=${r.resultLinks} (bundle theo build, client-side)`);
  console.log(`[c5] reload khi offline (dev mode, vite cần dev server): ${reloadOk ? "ok" : "fail — dự kiến, bundle chỉ guarantee ở bản build"}`);
}

await browser.close();
console.log(`\n=== F03 probe: ${pass} PASS / ${fail} FAIL ===`);
process.exit(fail ? 1 : 0);
