/**
 * Real-backend E2E helpers — zero-mock discipline.
 *
 * Everything talks to the REAL stack: BE :8000 (JWT) / :8001 (X-User-ID),
 * PostgreSQL via `docker exec readhead_postgres psql` for cleanup between
 * tests, and the AI provider the owner's BYOK key reaches. Nothing here may
 * use Playwright `route()` interception or fixture payloads.
 */
import { execSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

/** Owner-supplied BYOK key for real-AI journeys — loaded from the gitignored
 * `.env.e2e.local`, never from the repo. */
export const GEMINI_KEY =
  process.env.E2E_GEMINI_KEY ??
  (() => {
    try {
      const file = readFileSync(
        path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..", ".env.e2e.local"),
        "utf8",
      );
      return file.match(/E2E_GEMINI_KEY=(.+)/)?.[1]?.trim() ?? "";
    } catch {
      return "";
    }
  })();

export const JWT_BASE = process.env.E2E_BACKEND_URL ?? "http://localhost:8000";
export const USERID_BASE = process.env.E2E_USERID_BACKEND_URL ?? "http://localhost:8001";
export const PORTAL_URL = process.env.E2E_BASE_URL ?? "http://localhost:5174";

export const ADMIN = { email: "admin@readhead.test", password: "Admin#2026Test" };
export const READER = { email: "reader@readhead.test", password: "User#2026Test" };
export const GEMINI_MODEL = "gemini-3.1-flash-lite-preview";

export interface Session {
  access_token: string;
  refresh_token?: string;
}

/** Real login against the JWT backend. Throws with the response body on failure. */
export async function login(
  email: string,
  password: string,
  base: string = JWT_BASE,
): Promise<Session> {
  const r = await fetch(`${base}/api/v1/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password }),
  });
  const body = await r.json();
  if (!r.ok || !body?.data?.access_token) {
    throw new Error(`login ${email} failed: ${r.status} ${JSON.stringify(body).slice(0, 200)}`);
  }
  return body.data;
}

export function authHeader(s: Session): Record<string, string> {
  return { "Content-Type": "application/json", Authorization: `Bearer ${s.access_token}` };
}

/** Truncate the business tables between tests (never schema tables). */
export function cleanBusinessTables(): void {
  execSync(
    `docker exec readhead_postgres psql -U readhead_user -d readhead_db -c ` +
      `"TRUNCATE ai_feedback, quiz_records, conversations, reading_history, messages, highlights CASCADE;"`,
    { stdio: "pipe" },
  );
}

/** Run one SQL statement through the real postgres container. */
export function psql(sql: string): string {
  return execSync(
    `docker exec readhead_postgres psql -U readhead_user -d readhead_db -t -c "${sql.replaceAll('"', '\\"')}"`,
    { encoding: "utf8" },
  ).trim();
}

/** Consume the REAL SSE stream; returns raw body text (may be partial on error). */
export async function streamAI(
  session: Session,
  payload: Record<string, unknown>,
): Promise<{ status: number; body: string }> {
  const r = await fetch(`${JWT_BASE}/api/v1/ai/stream`, {
    method: "POST",
    headers: { ...authHeader(session), Accept: "text/event-stream" },
    body: JSON.stringify(payload),
  });
  const body = await r.text();
  return { status: r.status, body };
}

export function sseEvents(body: string): Array<{ event: string; data: string }> {
  const events: Array<{ event: string; data: string }> = [];
  let current = "";
  for (const line of body.split("\n")) {
    if (line.startsWith("event:")) current = line.slice(6).trim();
    else if (line.startsWith("data:") && current) {
      events.push({ event: current, data: line.slice(5).trim() });
    }
  }
  return events;
}
