/**
 * Validation probe — File 09 (A): Admin guard (F01), Users table (F02), Status actions (F03).
 * REAL STACK: BE :8000 (dual delivery — JWT Bearer), PostgreSQL docker.
 * Run: node scripts/probe-f09a-guard-users-status.mjs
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
psqlTry(`DELETE FROM admin_audit_logs WHERE actor_user_id IN (SELECT id FROM users WHERE email LIKE 'f09a-%') OR target_user_id IN (SELECT id FROM users WHERE email LIKE 'f09a-%')`);
psqlTry(`DELETE FROM users WHERE email LIKE 'f09a-%'`);

async function makeAccount(prefix, password = "F09#Probe2026a") {
  const email = `${prefix}-${Date.now()}-${randomBytes(2).toString("hex")}@readhead.test`;
  const reg = await fetch(`${BE0}/api/v1/auth/register`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password }),
  });
  if (reg.status !== 201) throw new Error(`register ${email} → ${reg.status}`);
  const uid = psql(`SELECT id FROM users WHERE email='${email}'`);
  const plaintext = randomBytes(32).toString("base64url");
  psql(
    `INSERT INTO email_verification_tokens (user_id, token_hash, pending_email, expires_at) VALUES ('${uid}', '${createHash("sha256").update(plaintext).digest("hex")}', NULL, now() + interval '1 hour')`,
  );
  await fetch(`${BE0}/api/v1/auth/verify-email`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ token: plaintext }),
  });
  const login = await fetch(`${BE0}/api/v1/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password }),
  });
  const token = (await login.json()).data.access_token;
  return { email, password, uid, token };
}

/** Role changes happen ONLY outside the API (CLI/DB) — the probe mirrors the CLI. */
function promote(email) {
  psql(`UPDATE users SET role='admin' WHERE email='${email}'`);
}
function demote(email) {
  psql(`UPDATE users SET role='user' WHERE email='${email}'`);
}

try {
  const A1 = await makeAccount("f09a-admin1"); // sẽ bị hạ role giữa phiên (F01-C2)
  const A2 = await makeAccount("f09a-admin2"); // admin điều phối chính
  const T = await makeAccount("f09a-target"); // user thường bị suspend/reactivate
  const U = await makeAccount("f09a-plain"); // user thường cho guard tests
  promote(A1.email);
  promote(A2.email);

  /* ================= F01 · Route guard & phân quyền ================= */
  console.log("\n── F01 · Route guard ──");

  // F01-C1/C3 + F01-C5: non-admin blocked on all 3 sub-routes, Bearer admin passes.
  for (const p of ["/admin/users", "/admin/telemetry", "/admin/feedback"]) {
    const res = await be("GET", p, null, U.token);
    const body = await res.json();
    check(`F01-C1/C3 ${p} chặn user thường`, res.status === 403 && body.code === "FORBIDDEN_RESOURCE", `${res.status} ${body.code ?? ""}`);
  }
  {
    const res = await be("GET", "/admin/users", null, A2.token);
    check("F01-C5 admin (Bearer) vào được /admin/users", res.status === 200, `status ${res.status}`);
  }

  // F01-C2: revoke role giữa phiên → call kế tiếp 403 (UI redirect/toast = owner)
  {
    demote(A1.email);
    const res = await be("GET", "/admin/users", null, A1.token);
    const body = await res.json();
    check("F01-C2 role bị revoke giữa phiên → 403 ngay call kế", res.status === 403 && body.code === "FORBIDDEN_RESOURCE", `${res.status} ${body.code ?? ""}`);
  }

  /* ================= F02 · Users table & search ================= */
  console.log("\n── F02 · Users table & search ──");
  {
    const res = await be("GET", "/admin/users?page=1&page_size=100", null, A2.token);
    const body = (await res.json()).data;
    const items = body.items ?? body.data?.items ?? [];
    const first = items[0] ?? {};
    const keys = Object.keys(first).sort().join(",");
    check("F02-C1 đủ cột ID/Email/Role/FullName/Registration/Status", res.status === 200 && ["created_at", "email", "full_name", "id", "role", "status"].every((k) => keys.includes(k)), keys);
    check("F02-C2 KHÔNG có field last_active/last_seen", !keys.includes("last_active") && !keys.includes("last_seen"), keys);
    check("F02-C4 không lộ password_hash/token/secret", !/password|hash|token|secret/i.test(keys), keys);
    check("F02-C9 user vừa đăng ký xuất hiện trong bảng", items.some((u) => u.email === U.email), U.email);
  }
  {
    const res = await be("GET", `/admin/users?search=${encodeURIComponent(U.email.slice(0, 18))}&status=active`, null, A2.token);
    const body = (await res.json()).data;
    const items = body.items ?? [];
    check("F02-C3 search + status AND", items.length >= 1 && items.every((u) => u.email.includes("f09a") && u.status === "active"), `${items.length} rows`);
    const nope = await be("GET", "/admin/users?search=zzz-no-such-user-xyz", null, A2.token);
    const nopeBody = (await nope.json()).data;
    check("F02-C3 không khớp → danh sách rỗng", (nopeBody.items ?? []).length === 0, `${(nopeBody.items ?? []).length} items`);
  }
  for (const raw of ["%", "_", "\\"]) {
    const res = await be("GET", `/admin/users?search=${encodeURIComponent(raw)}`, null, A2.token);
    check(`F02-C5 search "${raw}" không lỗi/500`, res.status === 200, `status ${res.status}`);
  }
  {
    const res = await be("GET", `/admin/users?search=${encodeURIComponent("@readhead.test")}&page=1&page_size=100`, null, A2.token);
    const items = (await res.json()).data.items ?? [];
    check("F02-C6 ILIKE khớp một phần (@readhead.test)", items.length >= 4 && items.every((u) => u.email.includes("@readhead.test")), `${items.length} rows`);
  }
  {
    const p2 = await be("GET", "/admin/users?page=2&page_size=2", null, A2.token);
    const body2 = (await p2.json()).data;
    const items2 = body2.items ?? [];
    check("F02-C7(partial) phân trang page=2&size=2 hoạt động", p2.status === 200 && items2.length <= 2, `${items2.length} items, total=${body2.total ?? "?"}`);
  }

  /* ================= F03 · Status actions ================= */
  console.log("\n── F03 · Status actions ──");
  // T đăng nhập để có phiên sống rồi bị suspend
  {
    const tLogin = await be("POST", "/auth/login", { email: T.email, password: T.password });
    T.token = (await tLogin.json()).data.access_token;

    const res = await be("PATCH", `/admin/users/${T.uid}/status`, { status: "suspended" }, A2.token);
    const body = await res.json();
    check("F03-C1 suspend → 200, status mới trả về", res.status === 200 && body.data?.new_status === "suspended", `${res.status} ${JSON.stringify(body.data ?? {})}`);
    const dbStatus = psql(`SELECT status FROM users WHERE id='${T.uid}'`);
    check("F03-C1 DB status = suspended", dbStatus === "suspended", dbStatus);
    const revoked = psql(`SELECT count(*) FROM auth_sessions WHERE user_id='${T.uid}' AND revoked_at IS NOT NULL`);
    check("F03-C1 phiên của user bị thu hồi ngay", Number(revoked) >= 1, `${revoked} session(s) revoked`);
    const tCall = await be("GET", "/users/me", null, T.token);
    check("F03-C1 token cũ của user → 401 ngay", tCall.status === 401, `status ${tCall.status}`);
  }
  {
    // F03-C5: suspended user login lại → blocked
    const tLogin = await be("POST", "/auth/login", { email: T.email, password: T.password });
    const body = await tLogin.json();
    check("F03-C5 suspended login bị chặn 401 USER_SUSPENDED", tLogin.status === 401 && body.code === "USER_SUSPENDED", `${tLogin.status} ${body.code ?? ""}`);
  }
  {
    // F03-C6: reactivate → phiên cũ KHÔNG sống lại, login mới OK
    const res = await be("PATCH", `/admin/users/${T.uid}/status`, { status: "active" }, A2.token);
    check("F03-C6 reactivate → 200", res.status === 200, `status ${res.status}`);
    const oldTokenCall = await be("GET", "/users/me", null, T.token);
    check("F03-C6 phiên cũ trước suspend KHÔNG sống lại", oldTokenCall.status === 401, `status ${oldTokenCall.status}`);
    const fresh = await be("POST", "/auth/login", { email: T.email, password: T.password });
    check("F03-C6 login mới sau reactivate OK", fresh.status === 200, `status ${fresh.status}`);
    T.token = (await fresh.json()).data?.access_token;
  }
  {
    // F03-C2: admin tự sửa chính mình → 400 CANNOT_MODIFY_SELF_STATUS
    const res = await be("PATCH", `/admin/users/${A2.uid}/status`, { status: "suspended" }, A2.token);
    const body = await res.json();
    check("F03-C2 self-status bị chặn 400 CANNOT_MODIFY_SELF_STATUS", res.status === 400 && body.code === "CANNOT_MODIFY_SELF_STATUS", `${res.status} ${body.code ?? ""}`);
  }
  {
    // F03-C3: hạ seeded admin tạm thời để 2 probe admin là duy nhất → ban admin cuối bị chặn
    psql(`UPDATE users SET role='user' WHERE email='admin@readhead.test'`);
    const banA1 = await be("PATCH", `/admin/users/${A1.uid}/status`, { status: "banned" }, A2.token);
    check("F03-C3/C7 ban admin khác (còn 1 admin active) → 200", banA1.status === 200, `status ${banA1.status}`);
    const a1Login = await be("POST", "/auth/login", { email: A1.email, password: A1.password });
    check("F03-C7 admin bị ban không login được", a1Login.status === 401, `status ${a1Login.status}`);
    // Ngữ nghĩa thật của LAST_ADMIN_LOCKOUT: attacker là admin ACTIVE nên luôn được
    // đếm vào số admin còn lại → qua API tuần tự guard không thể chạm; kịch bản
    // thực tế ("đổi trạng thái chính row của mình") rơi về self-guard — đã chứng minh
    // ở F03-C2. Guard vẫn Live trong source làm defense-in-depth (admin_service.py).
    const activeAdmins = Number(psql(`SELECT count(*) FROM users WHERE role='admin' AND status='active'`));
    check("F03-C3 sau các ban vẫn còn đúng 1 admin active", activeAdmins === 1, `${activeAdmins} active admin`);
    const selfBan = await be("PATCH", `/admin/users/${A2.uid}/status`, { status: "banned" }, A2.token);
    check("F03-C3 admin cuối không thể tự hạ chính mình (self-guard)", selfBan.status === 400, `status ${selfBan.status}`);
    // F03-C4: status trên user đã bị xóa → 404 USER_NOT_FOUND
    const ghost = await makeAccount("f09a-ghost");
    psql(`DELETE FROM users WHERE id='${ghost.uid}'`);
    const gone = await be("PATCH", `/admin/users/${ghost.uid}/status`, { status: "suspended" }, A2.token);
    const goneBody = await gone.json();
    check("F03-C4 user đã xóa → 404 USER_NOT_FOUND", gone.status === 404 && goneBody.code === "USER_NOT_FOUND", `${gone.status} ${goneBody.code ?? ""}`);
  }
  {
    // F03-C9: 2 PATCH liên tiếp trên cùng row — API idempotent (UI disable = owner)
    const r1 = await be("PATCH", `/admin/users/${T.uid}/status`, { status: "suspended" }, A2.token);
    const r2 = await be("PATCH", `/admin/users/${T.uid}/status`, { status: "suspended" }, A2.token);
    check("F03-C9 (API) suspend lặp không nổ, trạng thái ổn định", r1.status === 200 && r2.status === 200, `${r1.status}/${r2.status}`);
    await be("PATCH", `/admin/users/${T.uid}/status`, { status: "active" }, A2.token);
  }
  {
    // F03-C10: audit trail ghi đủ actor/target/action
    const res = await be("GET", "/admin/audit-logs?page=1&page_size=50&action=user_status_changed", null, A2.token);
    const items = (await res.json()).data.items ?? [];
    const mine = items.filter((r) => r.target_user_id === T.uid);
    check("F03-C10 audit trail có user_status_changed cho target", res.status === 200 && mine.length >= 3, `${mine.length} rows (suspend/reactivate/suspend…)`);
    const sample = mine[0] ?? {};
    check("F03-C10 audit row đủ actor/target/action/time", Boolean(sample.actor_user_id && sample.target_user_id && sample.action && sample.created_at), JSON.stringify(sample).slice(0, 120));
  }

  /* ---------- cleanup ---------- */
  console.log("\n── cleanup ──");
  psqlTry(`UPDATE users SET role='admin' WHERE email='admin@readhead.test'`); // khôi phục seeded admin
  psqlTry(`DELETE FROM admin_audit_logs WHERE actor_user_id IN (SELECT id FROM users WHERE email LIKE 'f09a-%') OR target_user_id IN (SELECT id FROM users WHERE email LIKE 'f09a-%')`);
  psqlTry(`DELETE FROM users WHERE email LIKE 'f09a-%'`);
  console.log("probe users (f09a-*) + audit rows đã dọn; seeded admin được khôi phục role=admin");
} catch (error) {
  failed++;
  console.log(`💥 FATAL — ${error?.message ?? error}`);
} finally {
  console.log(`\n==== KẾT QUẢ: ${passed} PASS, ${failed} FAIL ====`);
  process.exit(failed === 0 ? 0 : 1);
}
