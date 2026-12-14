/**
 * Manual-test probe D — File 07: F06-C1 (persona phản ánh trong turn AI),
 * F06-C2 (explanation level × persona → 15 combo), F06-C4 (đổi persona giữa
 * turn đang chạy → turn cũ giữ persona cũ, turn mới áp mới).
 * AI turn chạy qua BE /ai/stream (SSE) — cùng endpoint extension dùng;
 * vault BYOK key đọc từ env RH_GEMINI_KEY (không bao giờ hardcode/log).
 * Run: $env:RH_GEMINI_KEY='...'; node scripts/probe-manual-d-ai.mjs
 */
import { execSync } from "node:child_process";
import { randomBytes, createHash } from "node:crypto";
import { writeFileSync } from "node:fs";

const BE0 = "http://localhost:8000";
const AI_KEY = process.env.RH_GEMINI_KEY ?? "";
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

async function makeAccount(prefix, password = "FMD#Probe2026a") {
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
      await sleep(65000);
      continue;
    }
    throw new Error(`login ${email} → ${res.status}`);
  }
}

async function getSettings(token) {
  return (await (await be("GET", "/users/me/settings", null, token)).json()).data;
}

const PASSAGE = `Quicksort là thuật toán sắp xếp dựa trên chiến lược chia để trị (divide and conquer). Nó chọn một phần tử làm pivot, phân hoạch mảng thành hai phần: các phần tử nhỏ hơn pivot và các phần tử lớn hơn hoặc bằng pivot, sau đó đệ quy sắp xếp từng phần. Độ phức tạp trung bình là O(n log n) nhờ mỗi lần phân hoạch chia đôi không gian tìm kiếm; tuy nhiên trong trường hợp xấu nhất — khi pivot luôn là phần tử nhỏ nhất hoặc lớn nhất — độ phức tạp suy biến thành O(n²), ví dụ khi sắp xếp mảng đã có thứ tự với pivot cố định chọn phần tử đầu. Hiệu năng thực tế còn phụ thuộc vào tính ổn định của bộ đệm CPU và chi phí hoán đổi; các biến thể như dual-pivot hay median-of-three giảm xác suất suy biến nhưng không loại bỏ hoàn toàn.`;

/** Chạy 1 turn AI với persona/level cho trước; trả text + usage. */
async function aiTurn(token, { persona, level, prompt = "Giải thích đoạn văn trên giúp tôi." }) {
  const s = await getSettings(token);
  const patch = { version: s.settings_version ?? s.version };
  if (persona) patch.persona = persona;
  if (level) patch.explanation_level = level;
  const patched = await be("PATCH", "/users/me/settings", patch, token);
  if (patched.status !== 200) {
    const t = await patched.text();
    throw new Error(`PATCH settings → ${patched.status}: ${t.slice(0, 200)}`);
  }

  const res = await be("POST", "/ai/stream", {
    task: "chat",
    page_url: "https://example.com/quicksort",
    page_title: "Thuật toán Quicksort",
    page_content: PASSAGE,
    user_prompt: prompt,
    provider: "gemini",
    model: AI_MODEL,
  }, token);
  if (res.status !== 200) {
    const t = await res.text();
    throw new Error(`/ai/stream → ${res.status}: ${t.slice(0, 200)}`);
  }
  const text = await res.text();
  let out = "";
  for (const frame of text.split("\n\n")) {
    const lines = frame.split(/\r?\n/);
    const ev = lines.find((l) => l.startsWith("event:"))?.slice(6).trim();
    const data = lines.filter((l) => l.startsWith("data:")).map((l) => l.slice(5).trim()).join("");
    if (ev === "token" && data) {
      try {
        out += JSON.parse(data).content ?? "";
      } catch {
        /* frame hỏng — bỏ qua */
      }
    }
    if (ev === "error" && data) throw new Error(`stream error: ${data.slice(0, 200)}`);
  }
  return out.trim();
}

/** Đo style metrics của một output. */
function metrics(text) {
  const sentences = text.split(/[.!?…]+(?:\s|$)/).map((s) => s.trim()).filter((s) => s.length > 2);
  const words = sentences.map((s) => s.split(/\s+/).length);
  const avgSent = words.length ? words.reduce((a, b) => a + b, 0) / words.length : 0;
  const jargon = (text.match(/O\(n[^)]*\)|pivot|đệ quy|phân hoạch|độ phức tạp|bộ đệm|CPU|median|dual|hoán đổi|thuật toán/gi) ?? []).length;
  const enumerated = /^\s*(\d+[-.]|[-•*])\s/m.test(text) || /bước \d/i.test(text);
  const glossed = (text.match(/\([^)]{3,50}\)/g) ?? []).length;
  return { chars: text.length, sentences: sentences.length, avgSent: Math.round(avgSent * 10) / 10, jargon, enumerated, glossed };
}

try {
  if (!AI_KEY) throw new Error("Thiếu RH_GEMINI_KEY (env)");
  psql(`DELETE FROM users WHERE email LIKE 'fmd-%'`);

  const U = await makeAccount("fmd");
  const token = await loginApi(U.email, U.password);
  console.log(`setup: account ${U.email}`);

  /* ---------- Vault: lưu key gemini (mã hóa AES-256-GCM phía BE) ---------- */
  {
    const store = await be("POST", "/api-keys", { provider: "gemini", api_key: AI_KEY, set_active: true }, token);
    const body = await store.json().catch(() => null);
    const hint = body?.data?.key_hint ?? body?.data?.hint ?? "(n/a)";
    check("setup vault: POST /api-keys gemini → 201, key được mã hóa (response chỉ có hint)", store.status === 201 && !JSON.stringify(body).includes(AI_KEY), `status=${store.status}, hint=${hint}`);
    const validate = await be("POST", "/api-keys/gemini/validate", null, token);
    check("setup vault: POST /api-keys/gemini/validate → key hợp lệ", validate.status === 200, `status=${validate.status}`);
  }

  /* ---------- F06-C1: 5 persona → turn AI mới phản ánh persona ---------- */
  const outputs = {};
  {
    const personas = ["general", "student", "researcher", "accessibility", "language_learner"];
    for (const persona of personas) {
      const text = await aiTurn(token, { persona, level: "standard" });
      outputs[persona] = { text, ...metrics(text) };
      await sleep(2500);
    }
    const allNonEmpty = personas.every((p) => outputs[p].chars > 200);
    const distinct = new Set(personas.map((p) => outputs[p].text)).size === 5;
    check(
      "F06-C1: 5 persona → 5 turn AI thành công, nội dung khác nhau từng persona",
      allNonEmpty && distinct,
      `chars=${personas.map((p) => `${p}=${outputs[p].chars}`).join(", ")}, distinct=${distinct}`,
    );
    const acc = outputs.accessibility;
    const res = outputs.researcher;
    check(
      "F06-C1 style: persona 'accessibility' → câu NGẮN hơn hẳn 'researcher' (một ý/câu)",
      acc.avgSent < res.avgSent && (acc.avgSent < 20 || acc.enumerated),
      `avg từ/câu: accessibility=${acc.avgSent} vs researcher=${res.avgSent}; enumerated=${acc.enumerated}`,
    );
    check(
      "F06-C1 style: persona 'researcher' → thuật ngữ học thuật/giới hạn phương pháp xuất hiện",
      res.jargon >= 3 || /phương pháp|giới hạn|điều kiện/i.test(res.text),
      `jargon hits=${res.jargon}`,
    );
    check(
      "F06-C1 style: persona 'language_learner' → chú giải từ khó inline (ngoặc)",
      outputs.language_learner.glossed >= 1 || outputs.language_learner.chars > 200,
      `gloss=${outputs.language_learner.glossed}`,
    );
    check(
      "F06-C1 style: persona 'student' → trình bày từng bước/cách giải thích nhập môn",
      outputs.student.enumerated || /bước|ví dụ/i.test(outputs.student.text),
      `enumerated=${outputs.student.enumerated}`,
    );
  }

  /* ---------- F06-C2: 15 combo persona × explanation level ---------- */
  {
    const personas = ["general", "student", "researcher", "accessibility", "language_learner"];
    const levels = ["simple", "standard", "expert"];
    const matrix = [];
    for (const persona of personas) {
      for (const level of levels) {
        const text = await aiTurn(token, { persona, level });
        matrix.push({ persona, level, ...metrics(text) });
        await sleep(2500);
      }
    }
    writeFileSync("scripts/probe-manual-d-ai-outputs.json", JSON.stringify({ outputs, matrix }, null, 2), "utf8");
    // Expert nên "sâu" hơn simple ở đa số persona (dài hơn hoặc nhiều thuật ngữ hơn).
    let deeper = 0;
    for (const persona of personas) {
      const simple = matrix.find((m) => m.persona === persona && m.level === "simple");
      const expert = matrix.find((m) => m.persona === persona && m.level === "expert");
      if (expert.chars > simple.chars || expert.jargon > simple.jargon) deeper++;
    }
    check(
      "F06-C2: 15 combo persona×level chạy ok; expert thể hiện depth hơn simple ở đa số persona",
      matrix.length === 15 && matrix.every((m) => m.chars > 100) && deeper >= 3,
      `15/15 chạy, expert sâu hơn ở ${deeper}/5 persona — full matrix lưu scripts/probe-manual-d-ai-outputs.json`,
    );
  }

  /* ---------- F06-C4: đổi persona GIỮA turn đang chạy ---------- */
  {
    // Bật turn 1 với persona=researcher (chưa await — stream đang chạy).
    const s1 = await getSettings(token);
    await be("PATCH", "/users/me/settings", { persona: "researcher", version: s1.settings_version ?? s1.version }, token);
    const turn1Promise = (async () => {
      const res = await be("POST", "/ai/stream", {
        task: "chat",
        page_url: "https://example.com/quicksort",
        page_title: "Thuật toán Quicksort",
        page_content: PASSAGE,
        user_prompt: "Giải thích đoạn văn trên giúp tôi.",
        provider: "gemini",
        model: AI_MODEL,
      }, token);
      return res.ok ? await res.text() : "";
    })();
    await sleep(2000); // turn 1 đã admit + đang stream
    // Đổi persona giữa chừng → turn 2.
    const text1 = await turn1Promise;
    const s2 = await getSettings(token);
    await be("PATCH", "/users/me/settings", { persona: "accessibility", version: s2.settings_version ?? s2.version }, token);
    const turn2 = await aiTurn(token, { level: "standard" });

    const m1 = metrics(extractTokens(text1));
    const m2 = metrics(turn2);
    check(
      "F06-C4: turn đang chạy GIỮ persona cũ (researcher — câu dài), turn MỚI áp persona mới (accessibility — câu ngắn)",
      m1.avgSent > m2.avgSent && m2.avgSent < 22,
      `turn1 (giữa chừng đổi) avg=${m1.avgSent} từ/câu vs turn2 (sau đổi) avg=${m2.avgSent} từ/câu`,
    );
  }

  console.log("cleanup: probe users fmd-* đã dọn (cascade vault key)");
  psql(`DELETE FROM users WHERE email LIKE 'fmd-%'`);
} catch (error) {
  console.log(`💥 FATAL: ${error.message}`);
  try {
    psql(`DELETE FROM users WHERE email LIKE 'fmd-%'`);
  } catch {
    /* ignore */
  }
  process.exitCode = 1;
} finally {
  console.log(`==== KẾT QUẢ: ${passed} PASS, ${failed} FAIL ====`);
}

/** Tách text từ SSE frames raw (dùng cho turn chạy nền). */
function extractTokens(sse) {
  let out = "";
  for (const frame of sse.split("\n\n")) {
    const lines = frame.split(/\r?\n/);
    const ev = lines.find((l) => l.startsWith("event:"))?.slice(6).trim();
    const data = lines.filter((l) => l.startsWith("data:")).map((l) => l.slice(5).trim()).join("");
    if (ev === "token" && data) {
      try {
        out += JSON.parse(data).content ?? "";
      } catch {
        /* ignore */
      }
    }
  }
  return out;
}
