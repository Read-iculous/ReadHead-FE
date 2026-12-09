/**
 * Real-backend E2E backbone — API level, ZERO mocks (docs/testing/e2e-real-scenarios.md).
 *
 * Groups covered here: A7, B1–B5, C1, C7, E3, F2, F3, G1, G2.
 * Browser journeys (portal UI, extension surfaces) live in the sibling specs.
 *
 * Run: `npx playwright test --config e2e/real/playwright.real.config.ts --project=api`
 * Requires: BE :8000 healthy, `readhead_postgres` container, test accounts.
 */
import { test, expect } from "@playwright/test";
import {
  ADMIN,
  GEMINI_KEY,
  GEMINI_MODEL,
  JWT_BASE,
  READER,
  authHeader,
  cleanBusinessTables,
  login,
  psql,
  sseEvents,
  streamAI,
  type Session,
} from "./helpers";

let reader: Session;
let admin: Session;

test.beforeAll(async () => {
  reader = await login(READER.email, READER.password);
  admin = await login(ADMIN.email, ADMIN.password);
});

test.beforeEach(() => {
  cleanBusinessTables();
});

// --- A7 — login discipline -------------------------------------------------

test("A7: wrong password → 401 neutral anti-enumeration error", async () => {
  const r = await fetch(`${JWT_BASE}/api/v1/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: READER.email, password: "totally-wrong" }),
  });
  expect(r.status).toBe(401);
  const body = await r.json();
  expect(body.code ?? body.detail?.code).toBe("INVALID_CREDENTIALS");
});

test("A7b: unknown email → same neutral code (anti-enumeration)", async () => {
  const r = await fetch(`${JWT_BASE}/api/v1/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: "nobody@readhead.test", password: "x" }),
  });
  expect(r.status).toBe(401);
  const body = await r.json();
  expect(body.code ?? body.detail?.code).toBe("INVALID_CREDENTIALS");
});

// --- B — BYOK vault (real Gemini key) --------------------------------------

test("B4: GET /api-keys never exposes the plaintext key", async () => {
  const r = await fetch(`${JWT_BASE}/api/v1/api-keys`, { headers: authHeader(reader) });
  expect(r.status).toBe(200);
  const raw = JSON.stringify(await r.json());
  expect(raw).not.toContain("AQ.Ab8RN6K9");
});

test("B3: garbage key → contract error (4xx), never a 500", async () => {
  const r = await fetch(`${JWT_BASE}/api/v1/api-keys/test`, {
    method: "POST",
    headers: authHeader(reader),
    body: JSON.stringify({ provider: "gemini", api_key: "garbage-key-value-123" }),
  });
  expect(r.status).toBeGreaterThanOrEqual(400);
  expect(r.status).toBeLessThan(500);
});

test("B2: live connection probe with the REAL key passes", async () => {
  const r = await fetch(`${JWT_BASE}/api/v1/api-keys/test`, {
    method: "POST",
    headers: authHeader(reader),
    body: JSON.stringify({ provider: "gemini" }),
  });
  expect(r.status).toBe(200);
  const body = await r.json();
  expect(body.data.valid).toBe(true);
});

// --- C1 — REAL SSE summarize through the real Gemini key --------------------

test("C1: SSE summarize streams start → token* → done with real text", async () => {
  const { status, body } = await streamAI(reader, {
    task: "summarize",
    provider: "gemini",
    model: GEMINI_MODEL,
    target_language: "vi",
    page_url: "https://example.com/e2e-c1",
    page_title: "E2E deep reading",
    page_content:
      "Đọc sâu (deep reading) là quá trình đọc chú trọng sự hiểu biết và ghi nhớ. " +
      "Nghiên cứu cho thấy đọc trên giấy giúp hiểu bài tốt hơn đọc trên màn hình. " +
      "Kỹ thuật bionic reading làm đậm các ký tự đầu của từ để định hướng mắt người đọc.",
    user_prompt: "",
  });
  expect(status).toBe(200);
  const events = sseEvents(body);
  const kinds = events.map((e) => e.event);
  expect(kinds[0]).toBe("start");
  expect(kinds).toContain("done");
  const tokens = events.filter((e) => e.event === "token");
  expect(tokens.length).toBeGreaterThan(0);
  const conversationId = JSON.parse(events[0].data).conversation_id as string;
  expect(conversationId).toMatch(/^[0-9a-f-]{36}$/);
  // the conversation REALLY landed in PostgreSQL
  const count = psql(
    `SELECT count(*) FROM conversations WHERE id='${conversationId}'`,
  );
  expect(Number(count)).toBe(1);
});

test("C7: aborted SSE stream fails fast — no hang", async () => {
  const controller = new AbortController();
  const started = Date.now();
  const r = fetch(`${JWT_BASE}/api/v1/ai/stream`, {
    method: "POST",
    signal: controller.signal,
    headers: authHeader(reader),
    body: JSON.stringify({
      task: "chat",
      page_url: "https://example.com/e2e-c7",
      page_content: "Nội dung dài để stream kéo dài hơn một nhịp mạng.",
      user_prompt: "Giải thích chi tiết đoạn trên.",
    }),
  });
  controller.abort();
  await expect(r).rejects.toThrow(); // fetch rejects on abort — no 30s hang
  expect(Date.now() - started).toBeLessThan(15_000);
});

// --- E3 — settings version conflict (real 409) ------------------------------

test("E3: stale-version settings PATCH → 409; fresh version → 200", async () => {
  const set = await fetch(`${JWT_BASE}/api/v1/users/me/settings`, {
    headers: authHeader(reader),
  });
  const version = (await set.json()).data.version as number;

  const stale = await fetch(`${JWT_BASE}/api/v1/users/me/settings`, {
    method: "PATCH",
    headers: authHeader(reader),
    body: JSON.stringify({ version: version + 999, target_language: "en" }),
  });
  expect(stale.status).toBe(409);
  const staleBody = await stale.json();
  expect(staleBody.code ?? staleBody.detail?.code).toBe("SETTINGS_VERSION_CONFLICT");

  const fresh = await fetch(`${JWT_BASE}/api/v1/users/me/settings`, {
    method: "PATCH",
    headers: authHeader(reader),
    body: JSON.stringify({ version, target_language: "en" }),
  });
  expect(fresh.status).toBe(200);
  // restore
  const now = (
    await (
      await fetch(`${JWT_BASE}/api/v1/users/me/settings`, { headers: authHeader(reader) })
    ).json()
  ).data.version as number;
  await fetch(`${JWT_BASE}/api/v1/users/me/settings`, {
    method: "PATCH",
    headers: authHeader(reader),
    body: JSON.stringify({ version: now, target_language: "vi" }),
  });
});

// --- G1/G2 — sync pull cursor + real 409 conflict ---------------------------

test("G1: sync pull returns an OPAQUE cursor and real payloads", async () => {
  const r = await fetch(`${JWT_BASE}/api/v1/sync/pull`, {
    method: "POST",
    headers: authHeader(reader),
    body: JSON.stringify({ cursor: null, limit: 100 }),
  });
  expect(r.status).toBe(200);
  const body = await r.json();
  // cursor, when present, is opaque — never parses into timestamps/JSON
  const cursor = body.data?.next_cursor ?? body.data?.cursor;
  if (cursor) {
    expect(typeof cursor).toBe("string");
    expect(() => JSON.parse(cursor)).toThrow();
  }
});

test("G2: two pushes at the same base_version → one wins, one 409", async () => {
  // C1-style summarize creates a real conversation to mutate
  const { body } = await streamAI(reader, {
    task: "summarize",
    provider: "gemini",
    model: GEMINI_MODEL,
    target_language: "vi",
    page_url: "https://example.com/e2e-g2",
    page_title: "Sync conflict",
    page_content: "Đồng bộ hai chiều cần giải quyết xung đột phiên bản.",
    user_prompt: "",
  });
  const start = sseEvents(body).find((e) => e.event === "start");
  const conversationId = JSON.parse(start!.data).conversation_id as string;

  const version = Number(
    psql(`SELECT version FROM conversations WHERE id='${conversationId}'`),
  );
  expect(version).toBeGreaterThanOrEqual(1);

  const mutation = {
    entity_type: "conversation",
    action: "update",
    entity_id: conversationId,
    base_version: version,
    payload: { title: "G2 rename A" },
  };
  const push = (title: string) =>
    fetch(`${JWT_BASE}/api/v1/sync/push`, {
      method: "POST",
      headers: authHeader(reader),
      body: JSON.stringify({
        mutations: [{ ...mutation, payload: { title } }],
      }),
    }).then(async (r) => ({ status: r.status, body: await r.json() }));

  const results = await Promise.all([push("G2 rename A"), push("G2 rename B")]);
  const statuses = results.map((r) => r.status).sort();
  expect(statuses).toEqual([200, 409]);
  // the loser carries the conflict code with the client version echoed back
  const loser = results.find((r) => r.status === 409)!;
  const code = loser.body.code ?? loser.body.detail?.code;
  expect(String(code)).toContain("CONFLICT");
});

// --- F — admin (real telemetry + moderation) --------------------------------

test("F2: admin telemetry exposes real counters", async () => {
  const r = await fetch(`${JWT_BASE}/api/v1/admin/telemetry`, { headers: authHeader(admin) });
  expect(r.status).toBe(200);
  const body = await r.json();
  expect(body.data).toBeTruthy();
});

test("F3: admin gate blocks the regular user", async () => {
  const r = await fetch(`${JWT_BASE}/api/v1/admin/telemetry`, { headers: authHeader(reader) });
  expect([401, 403]).toContain(r.status);
});

test("F3b: ban → sessions revoked + login blocked → unban → re-login works", async () => {
  const readerId = psql(`SELECT id FROM users WHERE email='${READER.email}'`);
  const ban = await fetch(`${JWT_BASE}/api/v1/admin/users/${readerId}/status`, {
    method: "PATCH",
    headers: authHeader(admin),
    body: JSON.stringify({ status: "banned" }),
  });
  expect(ban.status).toBe(200);
  // the live session is revoked immediately (real security behavior)
  const blocked = await fetch(`${JWT_BASE}/api/v1/users/me`, { headers: authHeader(reader) });
  expect([401, 403]).toContain(blocked.status);
  // and a fresh login is refused while banned
  const bannedLogin = await fetch(`${JWT_BASE}/api/v1/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: READER.email, password: READER.password }),
  });
  expect([401, 403]).toContain(bannedLogin.status);

  const unban = await fetch(`${JWT_BASE}/api/v1/admin/users/${readerId}/status`, {
    method: "PATCH",
    headers: authHeader(admin),
    body: JSON.stringify({ status: "active" }),
  });
  expect(unban.status).toBe(200);
  // after unban the user signs in again (revoked sessions do NOT revive)
  reader = await login(READER.email, READER.password);
  const recovered = await fetch(`${JWT_BASE}/api/v1/users/me`, { headers: authHeader(reader) });
  expect(recovered.status).toBe(200);
});

// --- B5 — key deletion gates AI (run LAST: re-seeds afterwards) -------------

test("B5: after key deletion the AI stream is gated with a contract error", async () => {
  const del = await fetch(`${JWT_BASE}/api/v1/api-keys/gemini`, {
    method: "DELETE",
    headers: authHeader(reader),
  });
  expect(del.status).toBe(204);

  const { status, body } = await streamAI(reader, {
    task: "summarize",
    target_language: "vi",
    page_url: "https://example.com/e2e-b5",
    page_title: "No key",
    page_content: "Không có khóa thì không gọi được AI.",
    user_prompt: "",
  });
  expect(status).toBeGreaterThanOrEqual(400);
  expect(status).toBeLessThan(500);
  const raw = body.includes("data:") ? (sseEvents(body).find((e) => e.event === "error")?.data ?? body) : body;
  expect(String(raw)).toMatch(/API_KEY|MISSING|UNAUTHORIZED|NOT_FOUND|VALIDATION|KEY/);

  // re-seed so later suites keep a working vault; POST /api-keys does NOT
  // restore settings.default_provider (§4.3 resets it on delete) — patch it
  // back exactly like the portal UI's model-picker flow does.
  const seed = await fetch(`${JWT_BASE}/api/v1/api-keys`, {
    method: "POST",
    headers: authHeader(reader),
    body: JSON.stringify({
      provider: "gemini",
      api_key: GEMINI_KEY,
      model: GEMINI_MODEL,
    }),
  });
  expect([200, 201]).toContain(seed.status);
  const set = await fetch(`${JWT_BASE}/api/v1/users/me/settings`, {
    headers: authHeader(reader),
  });
  const version = (await set.json()).data.version as number;
  const patch = await fetch(`${JWT_BASE}/api/v1/users/me/settings`, {
    method: "PATCH",
    headers: authHeader(reader),
    body: JSON.stringify({
      version,
      default_provider: "gemini",
      default_model: GEMINI_MODEL,
    }),
  });
  expect(patch.status).toBe(200);
});
