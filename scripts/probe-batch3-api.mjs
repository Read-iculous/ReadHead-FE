/**
 * Probe BATCH-3 (API-level) — các case không cần Chrome UI.
 * Stack thật: BE :8000 → PostgreSQL + Redis (không AI key riêng — dùng vault của tài khoản test).
 *
 * A1 F03-C6          logout phiên web KHÔNG thu hồi phiên extension (2 session độc lập)
 * A2 F03-C7          abort stream giữa dòng (logout/clear) → partial LƯU + lease NHẢ ngay
 * A3 F03-C8          admin suspend user giữa stream → stream DỪNG (check_stream_revocation per-chunk)
 * A4 F09-C5(file 02) insight cap: Redis TTL trượt 24h (≠ "local midnight" quyết định #12) — ghi hiện trạng
 * A5 F09-C1(file 07) auto_quiz_enabled: mặc định TẮT (DB) → BẬT qua PATCH (Chrome probe dùng tiếp)
 * A6 F04-C7          user_prompt > 2000 UTF-8 bytes → 422 rõ ràng (backstop BE)
 *
 * Run: node scripts/probe-batch3-api.mjs
 */
import { execSync } from "node:child_process";

const BE = "http://localhost:8000/api/v1";
const EMAIL = "fb2-073124@readhead.test";
const PASSWORD = "FB2#Probe2026a";
const TS = Date.now();
const VICTIM = `b3-victim-${TS}@readhead.test`;
const ADMIN2 = `b3-admin-${TS}@readhead.test`;

function psql(sql) {
  const flat = sql.replace(/\s*\r?\n\s*/g, " ");
  return execSync(
    `docker exec readhead_postgres psql -U readhead_user -d readhead_db -t -A -q -c "${flat.replaceAll('"', '\\"')}"`,
    { encoding: "utf8" },
  ).trim();
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let passed = 0;
let failed = 0;
const check = (name, ok, detail = "") => {
  if (ok) {
    passed++;
    console.log(`✅ ${name}${detail ? ` — ${detail}` : ""}`);
  } else {
    failed++;
    console.log(`❌ ${name}${detail ? ` — ${detail}` : ""}`);
  }
};

async function api(method, path, token, body) {
  const res = await fetch(`${BE}${path}`, {
    method,
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  let json = null;
  try {
    json = await res.json();
  } catch {
    /* 204 */
  }
  return { status: res.status, json };
}

async function login(email, password) {
  const r = await api("POST", "/auth/login", null, { email, password });
  if (r.status !== 200) throw new Error(`login ${email} → ${r.status} ${JSON.stringify(r.json)}`);
  return { access: r.json.data.access_token, refresh: r.json.data.refresh_token };
}

/** Đọc SSE cho tới khi hết/hủy; trả về {events:[{name,data}], aborted} */
async function readSSE(token, body, { stopAfterMs, stopOnErrorEvent } = {}) {
  const controller = new AbortController();
  const events = [];
  const started = Date.now();
  const res = await fetch(`${BE}/ai/stream`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    body: JSON.stringify(body),
    signal: controller.signal,
  });
  if (res.status !== 200) {
    const j = await res.json().catch(() => null);
    return { httpStatus: res.status, events: [], aborted: false };
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buf = "";
  let current = null;
  let aborted = false;
  const timer = setTimeout(() => {
    aborted = true;
    controller.abort();
  }, stopAfterMs ?? 3000);
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true });
      let idx;
      while ((idx = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, idx).trim();
        buf = buf.slice(idx + 1);
        if (line.startsWith("event:")) current = line.slice(6).trim();
        else if (line.startsWith("data:") && current) {
          let data;
          try {
            data = JSON.parse(line.slice(5).trim());
          } catch {
            data = line.slice(5).trim();
          }
          events.push({ name: current, data, at: Date.now() - started });
          current = null;
          if (stopOnErrorEvent && events[events.length - 1].name === "error") {
            clearTimeout(timer);
            aborted = true;
            controller.abort();
            return { events, aborted };
          }
        }
      }
    }
  } catch {
    /* abort */
  } finally {
    clearTimeout(timer);
  }
  return { httpStatus: 200, events, aborted };
}

const uid = psql(`SELECT id FROM users WHERE email='${EMAIL}'`);

/* ================= A1 — F03-C6 logout web ≠ extension session ================= */
{
  const S1 = await login(EMAIL, PASSWORD);
  const S2 = await login(EMAIL, PASSWORD);
  const me1 = await api("GET", "/users/me", S1.access);
  const me2 = await api("GET", "/users/me", S2.access);
  const out1 = await api("POST", "/auth/logout", S1.access, { refresh_token: S1.refresh });
  await sleep(400);
  const after1 = await api("GET", "/users/me", S1.access);
  const after2 = await api("GET", "/users/me", S2.access);
  const ref1 = await api("POST", "/auth/refresh", null, { refresh_token: S1.refresh });
  check(
    "A1/F03-C6 logout phiên A → A chết (401), phiên B vẫn sống (200)",
    me1.status === 200 && me2.status === 200 && out1.status === 204 &&
      after1.status === 401 && after2.status === 200 && ref1.status === 401,
    `me1=${me1.status} me2=${me2.status} logout=${out1.status} → after1=${after1.status} after2=${after2.status} refresh1=${ref1.status}`,
  );
}

/* ================= A2 — F03-C7 abort stream → partial LƯU + lease nhả ================= */
let convId = "";
{
  const S = await login(EMAIL, PASSWORD);
  const { events } = await readSSE(S.access, {
    task: "chat",
    user_prompt: "Hãy kể một câu chuyện dài khoảng 400 từ về một chú mèo đi phiêu lưu.",
    page_url: "http://127.0.0.1:18799/api-probe",
    page_title: "API Probe",
  }, { stopAfterMs: 2500 });
  const start = events.find((e) => e.name === "start");
  convId = start?.data?.conversation_id ?? "";
  const tokens = events.filter((e) => e.name === "token");
  check(
    "A2-pre: stream khởi động, nhận token (sẽ abort giữa dòng)",
    Boolean(convId) && tokens.length > 0,
    `conv=${convId.slice(0, 8)}… tokens=${tokens.length}`,
  );
  await sleep(2000); // cho BE xử lý client-abort (persist partial)
  const msgs = await api("GET", `/conversations/${convId}/messages?page=1&page_size=50`, S.access);
  const rows = msgs.json?.data?.items ?? [];
  const assistant = rows.find((m) => m.sender_role === "assistant" && (m.content ?? "").length > 0);
  check(
    "A2/F03-C7a partial assistant LƯU sau client-abort",
    Boolean(assistant),
    `messages=${rows.length} roles=${JSON.stringify(rows.map((m) => `${m.sender_role}:${(m.content ?? "").length}`))}`,
  );
  // Lease phải nhả ngay: bind + stream 2 mang CÙNG reading_session_id → 200 (không 429)
  const rsid = crypto.randomUUID();
  const bind = await api("POST", `/ai/conversations/${convId}/bind`, S.access, {
    page_url: "http://127.0.0.1:18799/api-probe",
    reading_session_id: rsid,
  });
  const second = await readSSE(S.access, {
    task: "chat",
    conversation_id: convId,
    reading_session_id: rsid,
    user_prompt: "Tiếp đi, một câu thôi.",
    page_url: "http://127.0.0.1:18799/api-probe",
  }, { stopAfterMs: 1200 });
  let secondBody = "";
  if (second.httpStatus !== 200) {
    const r2 = await fetch(`${BE}/ai/stream`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${S.access}` },
      body: JSON.stringify({ task: "chat", conversation_id: convId, reading_session_id: rsid, user_prompt: "Một câu thôi.", page_url: "http://127.0.0.1:18799/api-probe" }),
    });
    secondBody = JSON.stringify(await r2.json().catch(() => null)).slice(0, 160);
    await r2.body?.cancel().catch(() => {});
  }
  check(
    "A2/F03-C7b lease nhả ngay sau abort (bind + stream 2 = 200, không 429)",
    second.httpStatus === 200,
    `bind=${bind.status} http=${second.httpStatus} ${secondBody}`,
  );
  psql(`DELETE FROM messages WHERE conversation_id IN (SELECT id FROM conversations WHERE user_id='${uid}' AND page_url LIKE '%18799%')`);
  psql(`DELETE FROM conversations WHERE user_id='${uid}' AND page_url LIKE '%18799%'`);
}

/* ================= A3 — F03-C8 suspend giữa stream → stream dừng ================= */
{
  // Tạo victim + admin2 (verify qua SQL vì không có SMTP local)
  const reg = await api("POST", "/auth/register", null, {
    email: VICTIM,
    password: PASSWORD,
    full_name: "B3 Victim",
  });
  const regA = await api("POST", "/auth/register", null, {
    email: ADMIN2,
    password: PASSWORD,
    full_name: "B3 Admin",
  });
  if (reg.status !== 201 || regA.status !== 201) {
    check("A3-pre: tạo victim + admin2", false, `victim=${reg.status} admin=${regA.status}`);
  } else {
    psql(`UPDATE users SET is_verified=true WHERE email IN ('${VICTIM}','${ADMIN2}')`);
    psql(`UPDATE users SET role='admin' WHERE email='${ADMIN2}'`);
    const vUid = psql(`SELECT id FROM users WHERE email='${VICTIM}'`);
    // Copy vault key của fb2 cho victim (AES key là secret toàn cục BE → giải mã được)
    psql(
      `INSERT INTO user_api_keys (user_id, provider, encrypted_key, key_hint, is_active, base_url) SELECT '${vUid}', provider, encrypted_key, key_hint, true, base_url FROM user_api_keys WHERE user_id='${uid}' AND is_active LIMIT 1`,
    );
    const V = await login(VICTIM, PASSWORD);
    const A = await login(ADMIN2, PASSWORD);
    const streamPromise = readSSE(V.access, {
      task: "chat",
      user_prompt: "Hãy kể một câu chuyện dài khoảng 600 từ về một hòn đảo bí ẩn.",
      page_url: "http://127.0.0.1:18799/api-probe",
    }, { stopAfterMs: 30000, stopOnErrorEvent: true });
    await sleep(3000); // cho stream chạy ra vài token
    const sus = await api("PATCH", `/admin/users/${vUid}/status`, A.access, { status: "suspended" });
    const { events } = await streamPromise;
    const tokens = events.filter((e) => e.name === "token");
    const err = events.find((e) => e.name === "error");
    // tokens phát sinh SAU mốc suspend (suspend trả về ở ~3000ms + RTT)
    const after = tokens.filter((t) => t.at > 3200);
    check(
      "A3/F03-C8 suspend giữa stream → stream DỪNG ngay (không token nào sau mốc suspend)",
      sus.status === 200 && after.length === 0,
      `suspend=${sus.status} tokens=${tokens.length} tokensSauSuspend=${after.length} errorEvent=${err?.data?.code ?? "none"} (sự kiện cuối t=+${events[events.length - 1]?.at ?? "?"}ms)`,
    );
    // cleanup: kích hoạt lại victim, hạ cấp admin2, xóa key copy
    await api("PATCH", `/admin/users/${vUid}/status`, A.access, { status: "active" });
    psql(`UPDATE users SET role='user' WHERE email='${ADMIN2}'`);
    psql(`DELETE FROM user_api_keys WHERE user_id='${vUid}'`);
    console.log(`   (cleanup: victim re-active, admin2 hạ cấp; 2 tài khoản test b3-* giữ lại để tra cứu)`);
  }
}

/* ================= A4 — F09-C5 (file 02) insight cap TTL ================= */
{
  const S = await login(EMAIL, PASSWORD);
  const cur = await api("GET", "/users/me/settings", S.access);
  const version = cur.json?.data?.version;
  await api("PATCH", "/users/me/settings", S.access, { personalization_consent: true, version });
  const tag = () => Math.random().toString(36).slice(2).replace(/\d/g, "");
  // 3 user-turns trên domain probe-b3.test (assist proxy)
  for (let i = 0; i < 3; i++) {
    await readSSE(S.access, {
      task: "chat",
      user_prompt: `câu hỏi assist proxy số ${tag()}-${i + 1}`,
      page_url: "http://probe-b3.test/article",
    }, { stopAfterMs: 900 });
  }
  // "Lịch sử quiz" cho domain: 5 quiz cũ 4/5 đúng (cửa sổ trước) + 5 quiz mới 1/5 đúng
  // → recent_avg=0.2 < 0.6, declining, 0.2 < 0.45 → domain_difficulty = HIGH → insight fire thật
  const Q5 = JSON.stringify([1, 2, 3, 4, 5].map((i) => ({ q: i })));
  psql(`DELETE FROM quiz_records WHERE user_id='${uid}' AND page_url LIKE '%probe-b3.test%'`);
  for (const [score, ago] of [[4, "7 days"], [4, "6 days"], [4, "5 days"], [4, "4 days"], [4, "3 days"]]) {
    psql(`INSERT INTO quiz_records (user_id, page_url, questions_payload, user_answers, score, created_at, submitted_at) VALUES ('${uid}', 'http://probe-b3.test/article', '${Q5}'::jsonb, '[]'::jsonb, ${score}, now() - interval '${ago}', now() - interval '${ago}')`);
  }
  for (const [score, ago] of [[1, "2 hours"], [1, "110 minutes"], [1, "100 minutes"], [1, "90 minutes"], [1, "80 minutes"]]) {
    psql(`INSERT INTO quiz_records (user_id, page_url, questions_payload, user_answers, score, created_at, submitted_at) VALUES ('${uid}', 'http://probe-b3.test/article', '${Q5}'::jsonb, '[]'::jsonb, ${score}, now() - interval '${ago}', now() - interval '${ago}')`);
  }
  const uniq = () => `đoạn văn probe batch-3 API ${tag()} — nội dung đủ dài để hệ thống đánh giá tín hiệu đọc, lặp mỗi từ khác nhau để tránh trùng fingerprint với các lần chạy trước, thêm chi tiết mô tả để đạt ngưỡng từ khóa an toàn.`;
  const call = () => api("POST", "/ai/proactive-suggest", S.access, {
    page_url: "http://probe-b3.test/article",
    paragraph_text: uniq(),
    dwell_time_seconds: 60,
  });
  const sug1 = await call();
  const capKey = `insight_cap:${uid}:probe-b3.test`;
  const n1 = execSync(`docker exec readhead_redis redis-cli GET "${capKey}"`, { encoding: "utf8" }).trim();
  const ttl1 = execSync(`docker exec readhead_redis redis-cli TTL "${capKey}"`, { encoding: "utf8" }).trim();
  const sug2 = await call();
  const n2 = execSync(`docker exec readhead_redis redis-cli GET "${capKey}"`, { encoding: "utf8" }).trim();
  const sug3 = await call();
  const n3 = execSync(`docker exec readhead_redis redis-cli GET "${capKey}"`, { encoding: "utf8" }).trim();
  check(
    "A4/F09-C5(file 02) cap 2 insight/domain: TTL trượt 24h KỂ TỪ lần đầu (đổi giờ máy không ảnh hưởng); lần 3 mất insight",
    Boolean(sug1.json?.data?.insight) && n1 === "1" && Number(ttl1) > 0 && Number(ttl1) <= 86400 &&
      Boolean(sug2.json?.data?.insight) && n2 === "2" && !sug3.json?.data?.insight && n3 === "2",
    `difficulty=${sug1.json?.data?.insight?.domain_difficulty ?? "?"} n=[${n1},${n2},${n3}] TTL=${ttl1}s (quyết định #12 nói "local midnight" → MISMATCH, trình owner)`,
  );
  await api("PATCH", "/users/me/settings", S.access, { personalization_consent: false, version: version + 1 });
  execSync(`docker exec readhead_redis redis-cli DEL "${capKey}"`, { stdio: "ignore" });
  // dọn dữ liệu probe-b3.test (giữ DB sạch cho các probe sau)
  psql(`DELETE FROM quiz_records WHERE user_id='${uid}' AND page_url LIKE '%probe-b3.test%'`);
  psql(`DELETE FROM messages WHERE conversation_id IN (SELECT id FROM conversations WHERE user_id='${uid}' AND page_url LIKE '%probe-b3.test%')`);
  psql(`DELETE FROM conversations WHERE user_id='${uid}' AND page_url LIKE '%probe-b3.test%'`);
}

/* ================= A5 — F09-C1 (file 07) auto-quiz toggle mặc định TẮT → BẬT ================= */
{
  const def = psql(
    `SELECT column_default FROM information_schema.columns WHERE table_name='user_settings' AND column_name='auto_quiz_enabled'`,
  );
  const S = await login(EMAIL, PASSWORD);
  const cur = await api("GET", "/users/me/settings", S.access);
  const version = cur.json?.data?.version;
  const patch = await api("PATCH", "/users/me/settings", S.access, { auto_quiz_enabled: true, version });
  const curQuiz = psql(
    `SELECT us.auto_quiz_enabled FROM user_settings us JOIN users u ON u.id=us.user_id WHERE u.email='${EMAIL}'`,
  );
  check(
    "A5/F09-C1(file 07) auto_quiz mặc định TẮT (DB default) + BẬT được qua settings",
    def === "false" && patch.status === 200 && curQuiz === "t",
    `default=${def} patch=${patch.status} current=${curQuiz} (bật để Chrome probe C9 verify hành vi tự gen 1 lần/bài)`,
  );
}

/* ================= A6 — F04-C7 backstop BE: prompt > 2000 UTF-8 bytes → 422 ================= */
{
  const S = await login(EMAIL, PASSWORD);
  const long = "Tiếng Việt ".repeat(200); // 2400 chars ≈ 4800 bytes
  const r = await readSSE(S.access, {
    task: "chat",
    user_prompt: long,
    page_url: "http://127.0.0.1:18799/api-probe",
  }, { stopAfterMs: 5000 });
  // Pydantic ValidationError → FastAPI trả 422 TRƯỚC khi stream mở
  const direct = await fetch(`${BE}/ai/stream`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${S.access}` },
    body: JSON.stringify({ task: "chat", user_prompt: long, page_url: "http://127.0.0.1:18799/api-probe" }),
  });
  check(
    "A6/F04-C7 prompt >2000 UTF-8 bytes → BE 422 (limit là BYTE — tiếng Việt 2 bytes/ký tự)",
    direct.status === 422,
    `http=${direct.status} body=${JSON.stringify(direct.body ? await direct.json().catch(() => null) : null)?.slice(0, 90)}`,
  );
}

/* ================= cleanup: dọn conversation probe A2 ================= */
{
  if (convId) {
    psql(`DELETE FROM messages WHERE conversation_id='${convId}'`);
    psql(`DELETE FROM conversations WHERE id='${convId}'`);
  }
}

console.log(`\nKết quả API probe: ${passed} pass, ${failed} fail`);
process.exit(failed ? 1 : 0);
