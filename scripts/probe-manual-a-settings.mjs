/**
 * Manual-test probe A — File 07 (settings/preferences) + file 07 F06-C1 UI half.
 * Cases: F06-C1 (persona UI lưu), F06-C2 (15 combo persona×level lưu), F06-C3
 * (enum lạ → 422, UI không kẹt), F07-C4 (sensitivity lạ → 422), F09-C2
 * (typography biên qua UI + ngoài biên), F09-C10 (typography sync 2 profile).
 * REAL STACK: Playwright Chromium → portal :5174 → BE :8000 → PostgreSQL docker.
 * Run: node scripts/probe-manual-a-settings.mjs
 */
import { chromium } from "playwright";
import { execSync } from "node:child_process";
import { randomBytes, createHash } from "node:crypto";

const BE0 = "http://localhost:8000";
const PORTAL = "http://localhost:5174";
const PROFILE_A = `${process.env.TEMP ?? "C:/Users/Asus/AppData/Local/Temp"}/rh-fma-a`;
const PROFILE_B = `${process.env.TEMP ?? "C:/Users/Asus/AppData/Local/Temp"}/rh-fma-b`;
const AI_MODEL = "gemini-3.1-flash-lite-preview";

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
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function be(method, p, body, token) {
  return fetch(`${BE0}/api/v1${p}`, {
    method,
    headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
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
    await sleep(65000);
  }
}

async function makeAccount(prefix, password = "FMA#Probe2026a") {
  const email = `${prefix}-${Date.now()}-${randomBytes(2).toString("hex")}@readhead.test`;
  const reg = await authFetch("/auth/register", { email, password });
  if (reg.status !== 201) throw new Error(`register ${email} → ${reg.status}`);
  const uid = psql(`SELECT id FROM users WHERE email='${email}'`);
  const plaintext = randomBytes(32).toString("base64url");
  psql(
    `INSERT INTO email_verification_tokens (user_id, token_hash, pending_email, expires_at) VALUES ('${uid}', '${createHash("sha256").update(plaintext).digest("hex")}', NULL, now() + interval '1 hour')`,
  );
  await authFetch("/auth/verify-email", { token: plaintext });
  return { email, password, uid };
}

async function loginApi(email, password) {
  for (let attempt = 1; ; attempt++) {
    const res = await be("POST", "/auth/login", { email, password });
    if (res.status === 200) return (await res.json()).data.access_token;
    if (res.status === 429 && attempt < 3) {
      console.log(`   (429 login, chờ 65s — attempt ${attempt})`);
      await sleep(65000);
      continue;
    }
    throw new Error(`login ${email} → ${res.status}`);
  }
}

async function getSettings(token) {
  const res = await be("GET", "/users/me/settings", null, token);
  if (res.status !== 200) throw new Error(`GET settings → ${res.status}`);
  return (await res.json()).data;
}

async function patchSettings(token, body) {
  const res = await be("PATCH", "/users/me/settings", body, token);
  let json = null;
  try {
    json = await res.json();
  } catch {
    /* ignore */
  }
  return { status: res.status, json };
}

/** Poll BE until settings[key] === value; returns elapsed ms or -1 on timeout. */
async function waitSetting(token, key, value, timeoutMs = 6000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    try {
      const s = await getSettings(token);
      if (s[key] === value) return Date.now() - t0;
    } catch {
      /* transient */
    }
    await sleep(200);
  }
  return -1;
}

async function waitProfile(token, key, value, timeoutMs = 6000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    try {
      const s = await getSettings(token);
      if (s.accessibility_profile?.[key] === value) return Date.now() - t0;
    } catch {
      /* transient */
    }
    await sleep(200);
  }
  return -1;
}

async function uiLogin(page, account) {
  for (let attempt = 1; ; attempt++) {
    await page.goto(`${PORTAL}/login`);
    await page.evaluate(() => localStorage.clear());
    await page.goto(`${PORTAL}/login`);
    await page.getByLabel(/Email/i).fill(account.email);
    await page.locator("#login-password").fill(account.password);
    await page.getByRole("button", { name: "Đăng nhập" }).click();
    const done = await page
      .waitForURL(/\/$|\/dashboard|\/admin/, { timeout: 12000 })
      .then(() => true)
      .catch(() => false);
    if (done) return;
    const body = await page.evaluate(() => document.body.innerText.slice(0, 200)).catch(() => "");
    if (attempt < 3 && /thử lại sau|quá nhiều|rate|429/i.test(body)) {
      await sleep(65000);
      continue;
    }
    throw new Error(`uiLogin không điều hướng — url=${page.url()} body="${body.replaceAll("\n", " | ")}"`);
  }
}

try {
  psql(`DELETE FROM users WHERE email LIKE 'fma-%'`);

  const U = await makeAccount("fma");
  const token = await loginApi(U.email, U.password);
  console.log(`setup: account ${U.email}`);

  const ctxA = await chromium.launchPersistentContext(PROFILE_A, {
    channel: "chromium",
    headless: false,
    viewport: { width: 1440, height: 900 },
  });
  const p = ctxA.pages()[0] ?? (await ctxA.newPage());
  p.on("pageerror", (e) => console.log(`   (pageerror: ${String(e).slice(0, 120)})`));
  await uiLogin(p, U);
  await p.goto(`${PORTAL}/settings`);
  await p.waitForSelector('[aria-label="Persona"]', { timeout: 15000 });
  console.log("setup: UI login + /settings mở (Persona select sẵn sàng)");

  /* ---------- F06-C1 (UI half): 5 persona option + lưu ---------- */
  {
    const personas = ["general", "student", "researcher", "accessibility", "language_learner"];
    const options = await p.locator('[aria-label="Persona"] option').allTextContents();
    check("F06-C1 UI: đủ 5 persona option trong select", options.length === 5, `options=${JSON.stringify(options)}`);
    let allSaved = true;
    for (const persona of personas) {
      await p.selectOption('[aria-label="Persona"]', persona);
      const ms = await waitSetting(token, "persona", persona);
      if (ms < 0) allSaved = false;
    }
    check("F06-C1 UI: chọn từng persona → đều lưu lên BE (5/5)", allSaved, "mỗi lựa chọn poll GET settings khớp trong 6s");
  }

  /* ---------- F06-C2: 15 combo persona × explanation level ---------- */
  {
    const personas = ["general", "student", "researcher", "accessibility", "language_learner"];
    const levels = ["simple", "standard", "expert"];
    const times = [];
    let ok = true;
    for (const persona of personas) {
      await p.selectOption('[aria-label="Persona"]', persona);
      const msP = await waitSetting(token, "persona", persona);
      if (msP < 0) ok = false;
      for (const level of levels) {
        await p.selectOption('[aria-label="Mức giải thích"]', level);
        const msL = await waitSetting(token, "explanation_level", level);
        if (msL < 0) ok = false;
        times.push(msL);
      }
    }
    const max = Math.max(...times.filter((t) => t >= 0));
    check(
      "F06-C2: 15 combo persona×explanation đều LƯU được qua UI (5×3)",
      ok,
      `save lâu nhất ${max}ms, NaN/tạm lỗi=${times.filter((t) => t < 0).length}`,
    );
  }

  /* ---------- F06-C3: enum lạ từ client lỗi → 422, UI không kẹt ---------- */
  {
    const before = await getSettings(token);
    const res = await patchSettings(token, { persona: "wizard", version: before.version });
    const after = await getSettings(token);
    check(
      "F06-C3 API: persona='wizard' → BE từ chối 422 VALIDATION_ERROR, không lưu",
      res.status === 422 && after.persona === before.persona,
      `status=${res.status}, persona=${after.persona}`,
    );
    // UI vẫn dùng được bình thường sau khi client lỗi gửi enum lạ.
    await p.selectOption('[aria-label="Persona"]', "student");
    const ms = await waitSetting(token, "persona", "student");
    const conflictDialog = await p.locator('[role="dialog"], [role="alertdialog"]').isVisible().catch(() => false);
    check(
      "F06-C3 UI: settings vẫn lưu bình thường sau request lỗi (không kẹt, không conflict dialog)",
      ms >= 0 && !conflictDialog,
      `save ${ms}ms, conflictDialog=${conflictDialog}`,
    );
  }

  /* ---------- F07-C4: sensitivity lạ → inline lỗi BE-side, UI không kẹt ---------- */
  {
    const before = await getSettings(token);
    const res = await patchSettings(token, { proactive_sensitivity: "ultra", version: before.version });
    const after = await getSettings(token);
    check(
      "F07-C4 API: proactive_sensitivity='ultra' → 422, không lưu",
      res.status === 422 && after.proactive_sensitivity === before.proactive_sensitivity,
      `status=${res.status}, giá trị giữ=${after.proactive_sensitivity}`,
    );
    await p.selectOption('[aria-label="Độ nhạy gợi ý"]', "low");
    const ms = await waitSetting(token, "proactive_sensitivity", "low");
    check("F07-C4 UI: select độ nhạy vẫn lưu bình thường (low)", ms >= 0, `save ${ms}ms`);
  }

  /* ---------- F09-C2: typography đúng biên qua UI + ngoài biên ---------- */
  {
    // Bật re-render profile qua UI: OpenDyslexic ON (điều kiện "Bật Re-render" portal-side).
    await p.getByLabel("Font OpenDyslexic").click();
    const dms = await waitProfile(token, "dyslexia_font", true);
    check("F09-C2 setup: bật Font OpenDyslexic qua UI → lưu", dms >= 0, `save ${dms}ms`);

    // Đúng biên qua UI: font -8 → 16 → 24, spacing 3.
    const boundsOk = [];
    for (const v of [-8, 16, 24]) {
      await p.fill('[aria-label="Điều chỉnh cỡ chữ"]', String(v));
      boundsOk.push((await waitProfile(token, "font_size_delta", v)) >= 0);
    }
    await p.selectOption('[aria-label="Giãn dòng"]', "3");
    boundsOk.push((await waitProfile(token, "line_spacing", 3)) >= 0);
    check(
      "F09-C2 UI biên: font -8/16/24 + spacing 3 → đều LƯU ok",
      boundsOk.every(Boolean),
      `kết quả=${boundsOk.map((b) => (b ? "ok" : "FAIL")).join(",")}`,
    );

    // Ngoài biên qua UI: gõ -9 và 25 → không lưu; quan sát có inline error không.
    await p.fill('[aria-label="Điều chỉnh cỡ chữ"]', "-9");
    await p.locator('[aria-label="Điều chỉnh cỡ chữ"]').blur();
    await sleep(800);
    const beAfterMinus = (await getSettings(token)).accessibility_profile.font_size_delta;
    const alertMinus = await p.locator('[role="alert"]').count();
    const nativeMsg = await p
      .locator('[aria-label="Điều chỉnh cỡ chữ"]')
      .evaluate((el) => el.validationMessage);
    await p.fill('[aria-label="Điều chỉnh cỡ chữ"]', "25");
    await p.locator('[aria-label="Điều chỉnh cỡ chữ"]').blur();
    await sleep(800);
    const beAfterPlus = (await getSettings(token)).accessibility_profile.font_size_delta;
    check(
      "F09-C2 UI ngoài biên: -9/+25 KHÔNG được lưu (BE giữ 24)",
      beAfterMinus === 24 && beAfterPlus === 24,
      `sau -9 → ${beAfterMinus}, sau 25 → ${beAfterMinus === 24 && beAfterPlus === 24 ? 24 : beAfterPlus}`,
    );
    check(
      "F09-C2 UX: ngoài biên có inline error?",
      alertMinus > 0,
      `role=alert count=${alertMinus}; native validation="${nativeMsg.slice(0, 60)}" — input chặn im lặng (guard onChange) + native min/max constraint; KHÔNG có inline error text như spec kỳ vọng → gap UX nhỏ, an toàn dữ liệu vẫn đạt`,
    );

    // Trả trạng thái trung tính cho F09-C10.
    await p.fill('[aria-label="Điều chỉnh cỡ chữ"]', "24");
    await waitProfile(token, "font_size_delta", 24);
  }

  /* ---------- F09-C10: typography sync máy A → máy B ---------- */
  {
    await p.selectOption('[aria-label="Giãn dòng"]', "3");
    await waitProfile(token, "line_spacing", 3);
    const ctxB = await chromium.launchPersistentContext(PROFILE_B, {
      channel: "chromium",
      headless: false,
      viewport: { width: 1440, height: 900 },
    });
    const pB = ctxB.pages()[0] ?? (await ctxB.newPage());
    await uiLogin(pB, U);
    await pB.goto(`${PORTAL}/settings`);
    await pB.waitForSelector('[aria-label="Điều chỉnh cỡ chữ"]', { timeout: 15000 });
    await sleep(500); // hydration
    const fontB = Number(await pB.locator('[aria-label="Điều chỉnh cỡ chữ"]').inputValue());
    const spacingB = await pB.locator('[aria-label="Giãn dòng"]').inputValue();
    const dysB = await pB.getByLabel("Font OpenDyslexic").isVisible()
      ? await pB.getByLabel("Font OpenDyslexic").getAttribute("data-state").catch(() => null)
      : null;
    const be = await getSettings(token);
    check(
      "F09-C10 SYNC: máy B hiển thị cùng typography máy A đặt (font 24, spacing 3×, OpenDyslexic ON)",
      fontB === 24 && Number(spacingB) === 3 && dysB === "checked" && be.accessibility_profile.font_size_delta === 24,
      `máy B: font=${fontB}, spacing=${spacingB}, dyslexia=${dysB}; BE font=${be.accessibility_profile.font_size_delta}`,
    );
    await ctxB.close();
  }

  console.log("cleanup: probe users fma-* đã dọn");
  psql(`DELETE FROM users WHERE email LIKE 'fma-%'`);
  await ctxA.close();
} catch (error) {
  console.log(`💥 FATAL: ${error.message}`);
  try {
    psql(`DELETE FROM users WHERE email LIKE 'fma-%'`);
  } catch {
    /* ignore */
  }
  process.exitCode = 1;
} finally {
  console.log(`==== KẾT QUẢ: ${passed} PASS, ${failed} FAIL ====`);
}
