/**
 * FE-32 — mock backend (Playwright route interception).
 *
 * Implements the `api/backend-contract.md` §2/§3 + SSE §6 subset used by the
 * smoke journeys. The fixtures are intentionally THIN: every response body
 * mirrors the same shapes the unit-test fixtures and FE-03 types use, so a
 * contract drift breaks the suite instead of being papered over here.
 *
 * Mock mode is selected by `E2E_BACKEND_URL` (unset/"mock" → mock; anything
 * else → staging, and NOTHING in the suite intercepts traffic).
 */
import type { BrowserContext, Page, Route } from "@playwright/test";

/** When true the specs must install the route-interception mock backend. */
export function shouldUseMockBackend(): boolean {
  const value = process.env.E2E_BACKEND_URL;
  return !value || value === "mock";
}

// ---------------------------------------------------------------------------
// Fixture data (shared shape source: src/shared/types + contract docs)
// ---------------------------------------------------------------------------

export const FIXTURE_USER = {
  id: "9f6d2e30-1e56-4a2e-9c2f-3f5a6b7c8d90",
  email: "e2e@readhead.test",
  full_name: "E2E Tester",
  avatar_url: null,
  role: "user",
  status: "active",
  is_verified: true,
  created_at: "2026-01-01T00:00:00.000Z",
  linked_accounts: [],
};

export const FIXTURE_SETTINGS = {
  id: "7c9e6679-7425-40de-944b-e07fc1f90ae7",
  default_provider: "openai",
  default_model: "gpt-4o-mini",
  target_language: "vi",
  ui_language: "vi",
  explanation_level: "standard",
  // FE-38 §4.3: the REAL accessibility-profile object (the old "none" string
  // predates the settings sub-page).
  accessibility_profile: {
    dyslexia_font: false,
    font_size_delta: 0,
    line_spacing: 1,
    bionic_reading: false,
    high_contrast: false,
  },
  proactive_assistance_enabled: true,
  proactive_sensitivity: "medium",
  data_protection_mode: false,
  privacy_mode_enabled: false,
  personalization_consent: true,
  persona: "general",
  dwell_tracking_enabled: true,
  auto_quiz_enabled: false,
  gaze_assist_enabled: false,
  presentation_mode: "bubble",
  blacklisted_domains: [],
  version: 5,
  updated_at: "2026-12-08T00:00:00.000Z",
};

// ---------------------------------------------------------------------------
// Stream state machine (SSE §6 frames)
// ---------------------------------------------------------------------------

export type StreamBehavior =
  | { kind: "happy"; text: string; citation?: Citation }
  | { kind: "error"; code: string; detail: string; partialText?: string };

export interface Citation {
  source_id: string;
  text_snippet: string;
  is_grounded: boolean;
  confidence: number | null;
}

export type SensitiveMode = "pass" | "be-blocked" | "unavailable";

export interface PushConflict {
  server_record: {
    id: string;
    version: number;
    is_deleted: boolean;
    updated_at: string;
    payload: Record<string, unknown>;
  };
  client_version: number;
}

/** Mutable per-test backend state — specs flip fields mid-journey. */
export interface MockBackendState {
  stream: StreamBehavior;
  sensitive: SensitiveMode;
  pushConflict: PushConflict | null;
}

export interface MockBackend {
  readonly state: MockBackendState;
  /** Call counts keyed by `"METHOD /api/v1/…"`. */
  calls: Record<string, number>;
  /** Request JSON bodies, in arrival order, keyed like `calls`. */
  bodies: Record<string, unknown[]>;
  count(key: string): number;
  lastBody(key: string): unknown;
}

export function installMockBackend(
  target: BrowserContext | Page,
  options: Partial<MockBackendState> = {},
): MockBackend {
  const state: MockBackendState = {
    stream: options.stream ?? {
      kind: "happy",
      text: defaultStreamText(),
      citation: {
        source_id: "p-1",
        text_snippet: "đoạn trích dẫn từ bài đọc",
        is_grounded: true,
        confidence: null,
      },
    },
    sensitive: options.sensitive ?? "pass",
    pushConflict: options.pushConflict ?? null,
  };
  const calls: Record<string, number> = {};
  const bodies: Record<string, unknown[]> = {};

  const bump = (key: string, body: unknown): void => {
    calls[key] = (calls[key] ?? 0) + 1;
    (bodies[key] ??= []).push(body);
  };

  const json = (route: Route, status: number, body: unknown): Promise<void> =>
    route.fulfill({
      status,
      contentType: "application/json",
      body: JSON.stringify(body),
    });
  const envelope = (route: Route, data: unknown, status = 200): Promise<void> =>
    json(route, status, { data, message: "ok" });

  void target.route("**/api/v1/**", async (route) => {
    const request = route.request();
    const method = request.method();
    const pathname = new URL(request.url()).pathname;
    const key = `${method} ${pathname}`;
    const payload: unknown = parseBody(request);

    // ---- Onboarding / identity (FE-25) --------------------------------
    if (method === "POST" && pathname.endsWith("/profiles")) {
      const body = (payload ?? {}) as { full_name?: string; profile_id?: string };
      bump(key, body);
      return envelope(route, { ...FIXTURE_USER, id: body.profile_id ?? FIXTURE_USER.id });
    }
    if (method === "GET" && pathname.endsWith("/users/me")) {
      bump(key, null);
      return envelope(route, FIXTURE_USER);
    }
    if (method === "GET" && pathname.endsWith("/users/me/settings")) {
      bump(key, null);
      return envelope(route, FIXTURE_SETTINGS);
    }
    // BYOK vault (FE-07): the journeys run with no keys — an empty vault.
    if (method === "GET" && pathname.endsWith("/api-keys")) {
      bump(key, null);
      return envelope(route, []);
    }
    if (method === "PATCH" && pathname.endsWith("/users/me/settings")) {
      bump(key, payload);
      return envelope(route, { ...FIXTURE_SETTINGS, ...(payload as object) });
    }

    // ---- Pre-flight scan (FE-16, fail-closed) -------------------------
    if (method === "POST" && pathname.endsWith("/ai/check-sensitive")) {
      bump(key, payload);
      if (state.sensitive === "unavailable") {
        return json(route, 500, { detail: "scan unavailable", code: "SERVICE_UNAVAILABLE" });
      }
      if (state.sensitive === "be-blocked") {
        return envelope(route, {
          is_sensitive: true,
          detected_types: ["api_key"],
          redacted_preview: "sk-████████████████████",
          blocked_by_policy: true,
        });
      }
      return envelope(route, {
        is_sensitive: false,
        detected_types: [],
        redacted_preview: "",
        blocked_by_policy: false,
      });
    }

    // ---- SSE stream (FE-04/FE-12) -------------------------------------
    if (method === "POST" && pathname.endsWith("/ai/stream")) {
      bump(key, payload);
      return route.fulfill({
        status: 200,
        contentType: "text/event-stream",
        body: sseBodyFor(state.stream),
      });
    }

    // ---- Sync engine (FE-18) ------------------------------------------
    if (method === "POST" && pathname.endsWith("/sync/pull")) {
      bump(key, payload);
      return envelope(route, {
        updated_conversations: [],
        updated_highlights: [],
        updated_settings: [],
        next_cursor: null,
        has_more: false,
        total_items_in_page: 0,
      });
    }
    if (method === "POST" && pathname.endsWith("/sync/push")) {
      bump(key, payload);
      if (state.pushConflict) {
        const { server_record, client_version } = state.pushConflict;
        return json(route, 409, {
          detail: "The record changed on another device.",
          code: "SYNC_CONFLICT",
          server_record,
          client_version,
        });
      }
      return envelope(route, { accepted: true });
    }

    // ---- Web portal auth (FE-24) --------------------------------------
    if (pathname.endsWith("/auth/login") || pathname.endsWith("/auth/refresh")) {
      bump(key, payload);
      return envelope(route, {
        access_token: "e2e-access-token",
        refresh_token: "e2e-refresh-token",
        token_type: "Bearer",
        expires_in: 900,
      });
    }
    if (method === "POST" && pathname.endsWith("/auth/logout")) {
      bump(key, payload);
      return envelope(route, null);
    }

    // Anything the journeys do not exercise degrades safely (404 → ApiError).
    bump(key, payload);
    return json(route, 404, { detail: "not mocked by FE-32 fixtures", code: "NOT_FOUND" });
  });

  return {
    state,
    calls,
    bodies,
    count(key) {
      return calls[key] ?? 0;
    },
    lastBody(key) {
      const list = bodies[key];
      return list?.[list.length - 1] ?? null;
    },
  };
}

function parseBody(request: { postData: () => string | null }): unknown {
  const raw = request.postData();
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return raw;
  }
}

/** SSE wire format: `event: <name>\ndata: <json>\n\n` frames (sseStreamReader). */
export function sseBodyFor(behavior: StreamBehavior): string {
  const frame = (event: string, data: unknown): string =>
    `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  const frames: string[] = [
    frame("start", {
      conversation_id: "b1e6c2a4-1111-4c2e-9c2f-3f5a6b7c8d91",
      message_id: "b1e6c2a4-2222-4c2e-9c2f-3f5a6b7c8d92",
    }),
  ];
  if (behavior.kind === "happy") {
    const text = behavior.text;
    // Split into a few token chunks — the reader appends verbatim.
    const chunks = text.match(/[\s\S]{1,24}/g) ?? [];
    chunks.forEach((content, index) => {
      frames.push(frame("token", { content, index }));
    });
    if (behavior.citation) {
      frames.push(frame("citation", behavior.citation));
    }
    frames.push(
      frame("done", {
        message_id: "b1e6c2a4-2222-4c2e-9c2f-3f5a6b7c8d92",
        finish_reason: "stop",
        provider: "openai",
        model: "gpt-4o-mini",
        total_tokens: 42,
        input_tokens: 30,
        output_tokens: 12,
        is_grounded: Boolean(behavior.citation),
        uncertainty_flag: false,
        grounding_notes: null,
      }),
    );
  } else {
    if (behavior.partialText) {
      frames.push(frame("token", { content: behavior.partialText, index: 0 }));
    }
    frames.push(frame("error", { code: behavior.code, detail: behavior.detail }));
  }
  return frames.join("");
}

function defaultStreamText(): string {
  return "Chương này giải thích kiến trúc tổng thể của hệ thống đọc thông minh và các ràng buộc quyền riêng tư của nó.";
}
