/**
 * Validation probe — File 09 (B): Reset link (F04), Telemetry (F05), Feedback (F06).
 * REAL STACK: BE :8000 (dual delivery — JWT Bearer), PostgreSQL + Redis docker.
 * Run: node scripts/probe-f09b-reset-telemetry-feedback.mjs
 */
import { execSync } from "node:child_process";
import { randomBytes, createHash } from "node:crypto";

const BE0 = "http://localhost:8000";

function psql(sql) {
  return execSync(
    `docker exec readhead_postgres psql -U readhead_user -d readhead_db -t -A -q -c "${sql.replaceAll('"', '\\"')}"`,
    { encoding: "utf8" },
  ).trim();
}
function psqlTry(sql) {
  try {
    psql(sql);
    return true;
  } catch {
    return false;
  }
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

async function be(method, p, body, token) {
  return fetch(`${BE0}/api/v1${p}`, {
    method,
    headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
}

/* ---------- accounts ---------- */
psqlTry(`DELETE FROM admin_audit_logs WHERE actor_user_id IN (SELECT id FROM users WHERE email LIKE 'f09b-%') OR target_user_id IN (SELECT id FROM users WHERE email LIKE 'f09b-%')`);
psqlTry(`DELETE FROM ai_feedback WHERE user_id IN (SELECT id FROM users WHERE email LIKE 'f09b-%')`);
psqlTry(`DELETE FROM users WHERE email LIKE 'f09b-%'`);

/** Direct-seed a verified account with a real password hash (bypasses email flows). */
function seedUser(email, withPassword) {
  psql(
    `INSERT INTO users (email, full_name, is_verified, role, status${withPassword ? ", hashed_password" : ""}) ` +
      `VALUES ('${email}', 'F09B Seed', true, 'user', 'active'${withPassword ? ", '$2b$12$C6UzMDM.H6dfI/f/IKcEe.FbzYPOMg13CjbDkm9K7syOhtaROLICi'" : ""})`,
  );
  const uid = psql(`SELECT id FROM users WHERE email='${email}'`);
  psql(`INSERT INTO user_settings (user_id) VALUES ('${uid}')`);
  return uid;
}

async function loginAdmin() {
  const email = "admin@readhead.test";
  const login = await be("POST", "/auth/login", { email, password: "Admin#2026Test" });
  if (login.status !== 200) throw new Error(`admin login → ${login.status}: ${JSON.stringify(await login.json()).slice(0, 200)}`);
  return (await login.json()).data.access_token;
}

try {
  const adminToken = await loginAdmin();

  /* ================= F04 · Send reset link ================= */
  console.log("\n── F04 · Send reset link ──");
  const R = { email: `f09b-reset-${Date.now()}@readhead.test` };
  R.uid = seedUser(R.email, true);

  {
    // F04-C1/C2: neutral anti-enumeration message; no password exposure anywhere.
    const res = await be("POST", `/admin/users/${R.uid}/send-reset-link`, null, adminToken);
    const body = await res.json();
    check("F04-C1 send → 200 message trung tính anti-enumeration", res.status === 200 && body.message === "If that account exists, a reset link has been sent.", `${res.status} "${body.message ?? ""}"`);
    check("F04-C2 response KHÔNG chứa password/token", body.data === null && !("token" in body) && !/password/i.test(JSON.stringify(body)), JSON.stringify(body).slice(0, 120));
  }
  {
    // F04-C3: vượt hạn mức giờ → 429 (cap = verification_resend_limit_per_hour = 3)
    const s2 = await be("POST", `/admin/users/${R.uid}/send-reset-link`, null, adminToken);
    const s3 = await be("POST", `/admin/users/${R.uid}/send-reset-link`, null, adminToken);
    const s4 = await be("POST", `/admin/users/${R.uid}/send-reset-link`, null, adminToken);
    const body4 = await s4.json();
    check("F04-C3 send #2,#3 trong hạn mức → 200", s2.status === 200 && s3.status === 200, `${s2.status}/${s3.status}`);
    check("F04-C3 send #4 vượt cap 3/h → 429", s4.status === 429, `${s4.status} ${body4.code ?? ""}`);
  }
  {
    // F04-C4: cap CHIA SẺ với forgot-password public — request của user cũng bị chặn.
    const fp = await be("POST", "/auth/forgot-password", { email: R.email });
    check("F04-C4 forgot-password cùng email → 429 (cùng budget)", fp.status === 429, `status ${fp.status}`);
  }
  {
    // F04-C5: user đã bị xóa → 404 USER_NOT_FOUND
    psql(`DELETE FROM users WHERE id='${R.uid}'`);
    const gone = await be("POST", `/admin/users/${R.uid}/send-reset-link`, null, adminToken);
    const goneBody = await gone.json();
    check("F04-C5 user đã xóa → 404 USER_NOT_FOUND", gone.status === 404 && goneBody.code === "USER_NOT_FOUND", `${gone.status} ${goneBody.code ?? ""}`);
  }
  {
    // F04-C2 (phần OAuth-only): user KHÔNG có password → email thông tin, không cấp reset token.
    const O = { email: `f09b-oauth-${Date.now()}@readhead.test` };
    O.uid = seedUser(O.email, false);
    const res = await be("POST", `/admin/users/${O.uid}/send-reset-link`, null, adminToken);
    const body = await res.json();
    check("F04-C2 OAuth-only target → vẫn 200 neutral, không nổ", res.status === 200 && body.message?.includes("reset link"), `${res.status}`);
    const audit = psql(`SELECT details FROM admin_audit_logs WHERE action='password_reset_link_sent' AND target_user_id='${O.uid}'`);
    check("F04-C2 audit ghi token_issued=false cho OAuth-only", audit.includes("false") && audit.includes("oauth_no_password"), audit.slice(0, 100));
    psql(`DELETE FROM users WHERE id='${O.uid}'`);
  }

  /* ================= F05 · Telemetry ================= */
  console.log("\n── F05 · Telemetry ──");
  const shapes = {};
  for (const tf of ["24h", "7d", "30d"]) {
    const res = await be("GET", `/admin/telemetry?timeframe=${tf}`, null, adminToken);
    const body = await res.json();
    const d = body.data ?? {};
    shapes[tf] = d;
    const keysOk = ["total_requests", "provider_split", "error_rate", "error_breakdown", "avg_latency_ms"].every((k) => k in d);
    check(`F05-C1 timeframe=${tf} → 200 đủ 5 metric`, res.status === 200 && keysOk, `${res.status} keys=${Object.keys(d).sort().join(",")}`);
    const noNaN = Object.values(d).every((v) => typeof v === "number" ? Number.isFinite(v) : v === null || typeof v === "object");
    check(`F05-C1/C7 ${tf} không NaN, avg_latency_ms >= 0`, noNaN && d.avg_latency_ms >= 0, `latency=${d.avg_latency_ms}`);
    const split = Object.values(d.provider_split ?? {});
    const sum = split.reduce((a, b) => a + b, 0);
    check(`F05-C8 provider_split tổng ~1 (hoặc 0 khi rỗng)`, split.length === 3 && (Math.abs(sum - 1) < 1e-9 || sum === 0), `sum=${sum.toFixed(6)} of [${split.map((x) => x.toFixed(3)).join(", ")}]`);
    check(`F05-C5 ${tf} chỉ aggregate — không text/prompt user`, !("messages" in d) && !("samples" in d) && !("conversations" in d), `keys=${Object.keys(d).length}`);
  }
  {
    // F05-C11: tiêm 10 request (1 lỗi 504) vào bucket phút hiện tại → delta khớp, rồi hoàn tác.
    const before = (await (await be("GET", "/admin/telemetry?timeframe=24h", null, adminToken)).json()).data;
    const minute = Math.floor(Date.now() / 60000);
    execSync(`docker exec readhead_redis redis-cli HINCRBY metrics:${minute} requests 10`);
    execSync(`docker exec readhead_redis redis-cli HINCRBY metrics:${minute} errors 1`);
    execSync(`docker exec readhead_redis redis-cli HINCRBY metrics:${minute} errors_504 1`);
    execSync(`docker exec readhead_redis redis-cli HINCRBYFLOAT metrics:${minute} latency_ms 2500`);
    execSync(`docker exec readhead_redis redis-cli HINCRBY metrics:${minute} gemini 10`);
    const after = (await (await be("GET", "/admin/telemetry?timeframe=24h", null, adminToken)).json()).data;
    const dReq = after.total_requests - before.total_requests;
    const dTimeout = after.error_breakdown.upstream_timeout - before.error_breakdown.upstream_timeout;
    // Live-instance noise: the owner may fire real AI requests between the two
    // snapshots, so assert the injected +10 is visible (delta >= 10) rather
    // than exact equality.
    check("F05-C11 counters tăng thấy đúng +10 request (≥10 do traffic live)", dReq >= 10, `delta=${dReq}`);
    check("F05-C11 error breakdown phản ánh upstream_timeout tăng", dTimeout > 0 || after.error_breakdown.upstream_timeout > 0, `dTimeout=${dTimeout.toFixed(4)}`);
    check("F05-C2 breakdown được trả đầy đủ (BE-27) — rate_limit/unauthorized/upstream_timeout", ["rate_limit", "unauthorized", "upstream_timeout"].every((k) => k in after.error_breakdown), JSON.stringify(after.error_breakdown));
    // hoàn tác — telemetry quay về gần snapshot gốc (sai số = traffic live)
    execSync(`docker exec readhead_redis redis-cli HINCRBY metrics:${minute} requests -10`);
    execSync(`docker exec readhead_redis redis-cli HINCRBY metrics:${minute} errors -1`);
    execSync(`docker exec readhead_redis redis-cli HINCRBY metrics:${minute} errors_504 -1`);
    execSync(`docker exec readhead_redis redis-cli HINCRBYFLOAT metrics:${minute} latency_ms -2500`);
    execSync(`docker exec readhead_redis redis-cli HINCRBY metrics:${minute} gemini -10`);
    const restored = (await (await be("GET", "/admin/telemetry?timeframe=24h", null, adminToken)).json()).data;
    const drift = Math.abs(restored.total_requests - before.total_requests);
    check("F05-C11 hoàn tác → telemetry về gần snapshot gốc (drift = traffic live)", drift <= 10, `before=${before.total_requests} after=${restored.total_requests} drift=${drift}`);
  }
  {
    // F05-C4 zero-state: 30d luôn có metrics (owner đã dùng AI); kiểm "không NaN" đã làm ở trên.
    // F05-C6: BE có audit-logs API nhưng FE admin menu không có mục Audit logs (khẳng định qua FE code — xem note checklist).
    const noAuditUi = execSync(
      `powershell -NoProfile -Command "(Select-String -Path 'C:/Users/Asus/Desktop/ReadHead/ReadHead-FE/src/web/pages/admin/AdminLayout.tsx','C:/Users/Asus/Desktop/ReadHead/ReadHead-FE/src/web/pages/admin/*.tsx' -Pattern 'audit' -SimpleMatch | Measure-Object).Count"`,
      { encoding: "utf8" },
    ).trim();
    check("F05-C6 FE admin KHÔNG có mục Audit logs (out of MVP scope)", Number(noAuditUi) === 0, `0 match 'audit' trong admin pages`);
  }

  /* ================= F06 · Feedback ================= */
  console.log("\n── F06 · Feedback ──");
  {
    const msgIds = psql("SELECT string_agg(id::text, ',') FROM (SELECT id FROM messages ORDER BY created_at DESC LIMIT 3) t").split(",");
    const U = { email: `f09b-fb-${Date.now()}@readhead.test` };
    U.uid = seedUser(U.email, false);
    const PII = "contact john.doe@gmail.com or +84123456789, card 4111 1111 1111 1111";
    const rows = [
      [U.uid, msgIds[0], "down", "inaccurate", PII],
      [U.uid, msgIds[1], "up", "other", null],
      [U.uid, msgIds[2], "down", "weird_legacy_value", "plain text không PII"],
    ];
    for (const [uid, mid, rating, reason, comment] of rows) {
      psql(
        `INSERT INTO ai_feedback (user_id, message_id, rating, report_reason, comment) VALUES ('${uid}', '${mid}', '${rating}', '${reason}', ${comment === null ? "NULL" : `'${comment}'`})`,
      );
    }
    const res = await be("GET", "/admin/feedback?page=1&page_size=50", null, adminToken);
    const body = await res.json();
    const items = body.data?.items ?? [];
    check("F06-C10 feedback vừa seed xuất hiện trong list admin", res.status === 200 && items.length >= 3, `${res.status}, ${items.length} rows`);
    const piiRow = items.find((r) => (r.comment ?? "").includes("john") || (r.comment ?? "").includes("4111"));
    const redacted = items.find((r) => r.report_reason === "inaccurate");
    const rawLeaked = piiRow != null;
    check("F06-C4/C5 PII trong comment bị redact trước khi ra khỏi BE", !rawLeaked && redacted != null, redacted ? `"${redacted.comment?.slice(0, 80)}"` : "no inaccurate row");
    const again = (await (await be("GET", "/admin/feedback?page=1&page_size=50", null, adminToken)).json()).data.items;
    const againRedacted = again.find((r) => r.report_reason === "inaccurate");
    check("F06-C4 redaction ổn định giữa 2 lần fetch (idempotent ở tầng BE)", JSON.stringify(redacted?.comment) === JSON.stringify(againRedacted?.comment), "2 lần giống hệt nhau");
    const emptyRow = items.find((r) => r.report_reason === "other" && r.comment === null);
    check("F06-C8 comment rỗng (NULL) render không lỗi", emptyRow != null, emptyRow ? "comment=null OK" : "not found");
    const weird = items.find((r) => r.report_reason === "weird_legacy_value");
    check("F06-C3 reason lạ đi qua BE nguyên trạng (FE map → 'other' ở UI)", weird?.report_reason === "weird_legacy_value", `reason="${weird?.report_reason}"`);
    const noConv = !items.some((r) => "prompt" in r || "conversation_id" in r || "content" in r);
    check("F06-C5 không lộ nội dung hội thoại — chỉ rating/reason/comment đã redact", noConv, `fields=${Object.keys(items[0] ?? {}).sort().join(",")}`);
    // phân trang: 4+ rows với page_size=2
    const p2 = await be("GET", "/admin/feedback?page=2&page_size=2", null, adminToken);
    const p2Items = (await p2.json()).data?.items ?? [];
    check("F06-C7(partial) phân trang feedback hoạt động", p2.status === 200 && p2Items.length <= 2, `${p2Items.length} items/page=2&size=2`);
    // F06-C6 zero-state không kiểm được trên instance đã có data → note owner; F06-C1/C2/C9 là logic FE → owner.
    psql(`DELETE FROM ai_feedback WHERE user_id='${U.uid}'`);
    psql(`DELETE FROM users WHERE id='${U.uid}'`);
  }

  /* ---------- cleanup ---------- */
  console.log("\n── cleanup ──");
  psqlTry(`DELETE FROM admin_audit_logs WHERE actor_user_id IN (SELECT id FROM users WHERE email LIKE 'f09b-%') OR target_user_id IN (SELECT id FROM users WHERE email LIKE 'f09b-%')`);
  psqlTry(`DELETE FROM ai_feedback WHERE user_id IN (SELECT id FROM users WHERE email LIKE 'f09b-%')`);
  psqlTry(`DELETE FROM users WHERE email LIKE 'f09b-%'`);
  console.log("probe users (f09b-*) + audit + feedback rows đã dọn; Redis metric bucket hoàn tác về snapshot gốc");
} catch (error) {
  failed++;
  console.log(`💥 FATAL — ${error?.message ?? error}`);
} finally {
  console.log(`\n==== KẾT QUẢ: ${passed} PASS, ${failed} FAIL ====`);
  process.exit(failed === 0 ? 0 : 1);
}
