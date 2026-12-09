/**
 * FE-37 extension token store unit tests (Spec v2 §2.6).
 *
 * Contract under test:
 *  - access token IN-MEMORY only; refresh persisted (`readhead_ext_refresh`
 *    — localStorage in tests, chrome.storage.local in the extension);
 *  - `POST /auth/refresh` single-flight with rotation write-back;
 *  - handoff idempotency (duplicate handoffs converge to one session);
 *  - auth rejection (401/403) purges, network failure keeps the tokens;
 *  - TOKENS ARE NEVER LOGGED (any console call containing a token fails).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { apiMock, MockApiError } = vi.hoisted(() => ({
  apiMock: vi.fn<(...args: unknown[]) => Promise<unknown>>(),
  MockApiError: class MockApiError extends Error {
    readonly status: number;
    constructor(status: number) {
      super(`mock-${status}`);
      this.name = "ApiError";
      this.status = status;
    }
  },
}));

vi.mock("@/shared/services/apiClient", () => ({
  api: apiMock,
  ApiError: MockApiError,
}));

import {
  applyHandoff,
  getAccessToken,
  getRefreshToken,
  hasSession,
  hasUsableAccessToken,
  purgeSession,
  refreshAccessToken,
  setHandoffTokens,
  verifySession,
} from "@/shared/services/extensionTokenStore";

const REFRESH_KEY = "readhead_ext_refresh";
const ACCESS = "handoff-access-token-value";
const REFRESH = "handoff-refresh-token-value";
const USER = { id: "user-1", email: "u@test.dev", role: "user" };

function handoffPayload() {
  return {
    type: "READHEAD_TOKEN_HANDOFF" as const,
    access_token: ACCESS,
    refresh_token: REFRESH,
    expires_in: 900,
  };
}

beforeEach(() => {
  apiMock.mockReset();
  purgeSession();
  localStorage.removeItem(REFRESH_KEY);
  // Default: /users/me and /auth/refresh succeed.
  apiMock.mockImplementation(async (...args: unknown[]) => {
    const init = args[1] as { json?: { refresh_token?: string } } | undefined;
    if (init?.json && typeof init.json === "object" && "refresh_token" in init.json) {
      return { access_token: "rotated-access", refresh_token: "rotated-refresh", expires_in: 900 };
    }
    return USER;
  });
});

afterEach(() => {
  purgeSession();
  localStorage.removeItem(REFRESH_KEY);
  vi.useRealTimers();
});

describe("token storage discipline (§2.6)", () => {
  it("keeps the access token in memory and the refresh token persisted", async () => {
    setHandoffTokens(ACCESS, REFRESH, 900);
    expect(getAccessToken()).toBe(ACCESS);
    expect(await getRefreshToken()).toBe(REFRESH);
    // The storage adapter JSON-serializes values (extension: chrome.storage).
    expect(JSON.parse(localStorage.getItem(REFRESH_KEY) ?? "null")).toBe(REFRESH);
  });

  it("expires the in-memory access token after expires_in", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-09T00:00:00Z"));
    setHandoffTokens(ACCESS, REFRESH, 900);
    expect(hasUsableAccessToken()).toBe(true);
    vi.setSystemTime(new Date("2026-12-09T00:16:00Z"));
    expect(hasUsableAccessToken()).toBe(false);
  });

  it("hasSession reflects the persisted refresh token only", async () => {
    expect(await hasSession()).toBe(false);
    setHandoffTokens(ACCESS, REFRESH, 900);
    expect(await hasSession()).toBe(true);
    purgeSession();
    expect(await hasSession()).toBe(false);
    expect(getAccessToken()).toBeNull();
  });
});

describe("applyHandoff (idempotent, §2.6 scenario)", () => {
  it("stores the pair and verifies via GET /users/me with the Bearer token", async () => {
    const user = await applyHandoff(handoffPayload());
    expect(user.id).toBe("user-1");
    expect(apiMock).toHaveBeenCalledWith("/users/me", { bearer: ACCESS });
    expect(getAccessToken()).toBe(ACCESS);
    expect(await getRefreshToken()).toBe(REFRESH);
  });

  it("is idempotent: applying the same handoff twice converges", async () => {
    const first = await applyHandoff(handoffPayload());
    const second = await applyHandoff(handoffPayload());
    expect(second.id).toBe(first.id);
    expect(await getRefreshToken()).toBe(REFRESH);
    expect(getAccessToken()).toBe(ACCESS);
  });

  it("purges on an auth rejection (401) so a dead session never sticks", async () => {
    apiMock.mockRejectedValue(new MockApiError(401));
    await expect(applyHandoff(handoffPayload())).rejects.toThrow();
    expect(getAccessToken()).toBeNull();
    expect(await getRefreshToken()).toBeNull();
    expect(await hasSession()).toBe(false);
  });

  it("keeps the tokens on a network failure (refresh lifecycle can recover)", async () => {
    apiMock.mockRejectedValue(new Error("offline"));
    await expect(applyHandoff(handoffPayload())).rejects.toThrow("offline");
    expect(getAccessToken()).toBe(ACCESS);
    expect(await getRefreshToken()).toBe(REFRESH);
  });

  it("rejects malformed payloads before touching storage", async () => {
    await expect(
      applyHandoff({ type: "READHEAD_TOKEN_HANDOFF", access_token: "", refresh_token: "", expires_in: 0 }),
    ).rejects.toThrow("invalid-handoff-payload");
    await expect(applyHandoff({ type: "OTHER" } as never)).rejects.toThrow();
    expect(await hasSession()).toBe(false);
    expect(apiMock).not.toHaveBeenCalled();
  });
});

describe("refreshAccessToken single-flight", () => {
  it("shares ONE /auth/refresh across concurrent callers and rotates", async () => {
    setHandoffTokens(ACCESS, REFRESH, 900);
    const [a, b] = await Promise.all([refreshAccessToken(), refreshAccessToken()]);
    const refreshCalls = apiMock.mock.calls.filter(
      (call) => (call[1] as { json?: { refresh_token?: string } } | undefined)?.json?.refresh_token !== undefined,
    );
    expect(refreshCalls).toHaveLength(1);
    expect(refreshCalls[0][1] as { json: unknown }).toEqual({
      method: "POST",
      public: true,
      json: { refresh_token: REFRESH },
    });
    expect(a).toBe("rotated-access");
    expect(b).toBe("rotated-access");
    expect(await getRefreshToken()).toBe("rotated-refresh");
    expect(getAccessToken()).toBe("rotated-access");
  });

  it("rejects without a persisted refresh token and sends nothing", async () => {
    await expect(refreshAccessToken()).rejects.toThrow("no-refresh-token");
    expect(apiMock).not.toHaveBeenCalled();
  });

  it("verifySession throws without an access token", async () => {
    await expect(verifySession()).rejects.toThrow("no-access-token");
  });
});

describe("security: tokens are never logged", () => {
  it("no console method receives the token values during a handoff", async () => {
    const consoleSpies = ["log", "info", "warn", "error", "debug"].map((method) =>
      vi.spyOn(console, method as "log").mockImplementation(() => undefined),
    );
    try {
      await applyHandoff(handoffPayload());
      await refreshAccessToken().catch(() => undefined);
      for (const spy of consoleSpies) {
        for (const call of spy.mock.calls) {
          for (const arg of call) {
            expect(String(arg)).not.toContain(ACCESS);
            expect(String(arg)).not.toContain(REFRESH);
          }
        }
      }
    } finally {
      vi.restoreAllMocks();
    }
  });
});
