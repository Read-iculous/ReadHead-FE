/**
 * Web portal auth + service tests (FE-20) — token lifecycle (§6 silent boot,
 * purge discipline), route-guard redirect safety, the usage grouping the
 * dashboard chart consumes, error-code mapping, and the Bearer service layer
 * (history query params + highlights pagination with tombstone filtering).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const apiMock = vi.fn();

vi.mock("@/shared/services/apiClient", async () => {
  const actual = await import("@/shared/services/apiClient");
  return { ...actual, api: (...args: unknown[]) => apiMock(...args) };
});

import {
  getAccessToken,
  getRefreshToken,
  hasRefreshToken,
  purgeTokens,
  setTokens,
} from "@/web/auth/tokenStore";
import { adoptOAuthTokens, useWebAuthStore } from "@/web/auth/useWebAuthStore";
import { safeInternalRedirect } from "@/web/guards/RequireAuth";
import { groupUsageByDate } from "@/web/pages/dashboard/OverviewPage";
import { accountChangeMessage, authFlowMessage, toApiErrorView } from "@/web/lib/errorMessages";
// errorMessages resolves through i18next — initialize the shared instance.
import "@/shared/i18n";
import { fetchHistory, fetchWebHighlights } from "@/web/services/webPortalService";

function view(status: number, code: string, detail = "detail", retryAfter?: number) {
  return { status, code, detail, field: null, retryAfter };
}

describe("tokenStore", () => {
  beforeEach(() => {
    purgeTokens();
  });

  it("keeps the access token in memory and the refresh token in localStorage", () => {
    setTokens("access-1", "refresh-1");
    expect(getAccessToken()).toBe("access-1");
    expect(getRefreshToken()).toBe("refresh-1");
    expect(hasRefreshToken()).toBe(true);
  });

  it("purge removes both tokens", () => {
    setTokens("access-1", "refresh-1");
    purgeTokens();
    expect(getAccessToken()).toBeNull();
    expect(hasRefreshToken()).toBe(false);
  });

  it("adoptOAuthTokens fills the same store (FE-37 handoff path)", () => {
    adoptOAuthTokens("a", "r");
    expect(getAccessToken()).toBe("a");
    expect(getRefreshToken()).toBe("r");
  });
});

describe("useWebAuthStore", () => {
  beforeEach(() => {
    purgeTokens();
    useWebAuthStore.setState({ status: "booting", user: null });
    apiMock.mockReset();
  });

  it("boots to anon when no refresh token exists", async () => {
    await useWebAuthStore.getState().boot();
    expect(useWebAuthStore.getState().status).toBe("anon");
    expect(useWebAuthStore.getState().user).toBeNull();
  });

  it("boots to authed via refresh + GET /users/me", async () => {
    setTokens("stale-access", "refresh-1");
    apiMock
      .mockResolvedValueOnce({
        access_token: "fresh-access",
        refresh_token: "rotated-refresh",
        token_type: "bearer",
        expires_in: 900,
      })
      .mockResolvedValueOnce({
        id: "u1",
        email: "a@b.c",
        full_name: null,
        avatar_url: null,
        role: "user",
        status: "active",
        is_verified: true,
        created_at: "2026-01-01T00:00:00Z",
        linked_accounts: [],
      });

    await useWebAuthStore.getState().boot();
    expect(useWebAuthStore.getState().status).toBe("authed");
    expect(useWebAuthStore.getState().user?.role).toBe("user");
    // The rotated tokens are persisted (§6 silent boot writes back).
    expect(getAccessToken()).toBe("fresh-access");
    expect(getRefreshToken()).toBe("rotated-refresh");
  });

  it("forceSignOut purges tokens and drops the user", () => {
    setTokens("a", "r");
    useWebAuthStore.setState({ status: "authed", user: { id: "u1" } as never });
    useWebAuthStore.getState().forceSignOut();
    expect(getAccessToken()).toBeNull();
    expect(useWebAuthStore.getState().status).toBe("anon");
    expect(useWebAuthStore.getState().user).toBeNull();
  });

  it("demoteToUser flips the role (403 revocation signal)", () => {
    useWebAuthStore.setState({ status: "authed", user: { id: "u1", role: "admin" } as never });
    useWebAuthStore.getState().demoteToUser();
    expect(useWebAuthStore.getState().user?.role).toBe("user");
  });
});

describe("safeInternalRedirect", () => {
  it("accepts internal paths", () => {
    expect(safeInternalRedirect("/dashboard?x=1")).toBe("/dashboard?x=1");
  });
  it("rejects external and protocol-relative targets", () => {
    expect(safeInternalRedirect("https://evil.test")).toBeNull();
    expect(safeInternalRedirect("//evil.test")).toBeNull();
    expect(safeInternalRedirect("/\\evil.test")).toBeNull(); // /\ parses like // in browsers (F08-C3)
    expect(safeInternalRedirect("javascript:alert(1)")).toBeNull();
    expect(safeInternalRedirect("%2F%2Fevil.test")).toBeNull(); // decoded by the URL parser first
    expect(safeInternalRedirect(null)).toBeNull();
  });
});

describe("groupUsageByDate", () => {
  it("sums rows per day across providers/models and sorts ascending", () => {
    const grouped = groupUsageByDate([
      { date: "2026-12-02", provider: "openai", model: "gpt", request_count: 2, input_tokens: 0, output_tokens: 0 },
      { date: "2026-12-01", provider: "gemini", model: "flash", request_count: 1, input_tokens: 0, output_tokens: 0 },
      { date: "2026-12-02", provider: "openai", model: "mini", request_count: 3, input_tokens: 0, output_tokens: 0 },
    ]);
    expect(grouped).toEqual([
      { date: "2026-12-01", requests: 1 },
      { date: "2026-12-02", requests: 5 },
    ]);
  });
});

describe("error mapping", () => {
  it("maps login codes to neutral anti-enumeration copy", () => {
    expect(authFlowMessage(view(401, "INVALID_CREDENTIALS"))).toMatch(/Email hoặc mật khẩu/);
    expect(authFlowMessage(view(409, "EMAIL_ALREADY_EXISTS"))).toMatch(/có thể đã tồn tại/);
  });

  it("renders the 429 countdown when retryAfter is present", () => {
    expect(authFlowMessage(view(429, "RATE_LIMIT_EXCEEDED", "detail", 30))).toMatch(/30s/);
  });

  it("maps NO_PASSWORD_SET to reset-link guidance", () => {
    expect(accountChangeMessage(view(400, "NO_PASSWORD_SET"))).toMatch(/Quên mật khẩu/);
  });

  it("toApiErrorView falls back for non-ApiError throws", () => {
    const result = toApiErrorView(new Error("boom"));
    expect(result.status).toBe(0);
    expect(result.code).toBe("UNKNOWN");
  });
});

describe("webPortalService", () => {
  afterEach(() => {
    apiMock.mockReset();
  });

  it("fetchHistory sends search/from/to/domain as query params", async () => {
    setTokens("a", "r");
    apiMock.mockResolvedValue({ items: [], total: 0, page: 1, page_size: 20, total_pages: 0 });
    await fetchHistory({ page: 2, search: "vu", from: "2026-12-01", to: "2026-12-07", domain: "example.net" });
    const [path, options] = apiMock.mock.calls[0] as [string, { query: Record<string, unknown> }];
    expect(path).toBe("/reading/history");
    expect(options.query).toMatchObject({
      page: 2,
      page_size: 20,
      search: "vu",
      from: "2026-12-01",
      to: "2026-12-07",
      domain: "example.net",
    });
  });

  it("fetchWebHighlights pages to the end and filters tombstones", async () => {
    setTokens("a", "r");
    apiMock
      .mockImplementationOnce(async () => ({
        items: [
          { id: "h1", is_deleted: false },
          { id: "h2", is_deleted: true },
        ],
        total_pages: 2,
      }))
      .mockImplementationOnce(async () => ({
        items: [{ id: "h3", is_deleted: false }],
        total_pages: 2,
      }));
    const items = await fetchWebHighlights();
    expect(items.map((item) => item.id)).toEqual(["h1", "h3"]);
    expect(apiMock.mock.calls.length).toBe(2);
  });

  it("throws the mapped 401 ApiError when there is no access token", async () => {
    purgeTokens();
    await expect(fetchHistory({})).rejects.toMatchObject({ status: 401 });
  });
});
