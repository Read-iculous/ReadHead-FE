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
import { ApiError } from "@/shared/services/apiClient";
import { adoptOAuthTokens, useWebAuthStore } from "@/web/auth/useWebAuthStore";
import { safeInternalRedirect } from "@/web/guards/RequireAuth";
import { formatTokens, groupUsageByPeriod } from "@/web/pages/dashboard/usageChart";
import { buildJson, buildMarkdown, buildPrintableHtml, type ExportBundle } from "@/web/services/exportNotesBundle";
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

  it("keeps the session on a NETWORK boot failure — bootFailed, never a purge (BUG #8)", async () => {
    setTokens("stale-access", "refresh-1");
    // Offline reload: the fetch itself fails — that says NOTHING about the
    // refresh token's validity, so the session must survive.
    apiMock.mockRejectedValueOnce(new TypeError("fetch failed"));
    await useWebAuthStore.getState().boot();
    expect(useWebAuthStore.getState().status).toBe("bootFailed");
    expect(hasRefreshToken()).toBe(true);
    expect(useWebAuthStore.getState().user).toBeNull();
  });

  it("purges only on a DEFINITIVE 401 boot rejection (BUG #8)", async () => {
    setTokens("stale-access", "refresh-1");
    apiMock.mockRejectedValueOnce(
      new ApiError(401, { code: "INVALID_REFRESH_TOKEN", detail: "expired" }),
    );
    await useWebAuthStore.getState().boot();
    expect(useWebAuthStore.getState().status).toBe("anon");
    expect(hasRefreshToken()).toBe(false);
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

describe("groupUsageByPeriod (F08)", () => {
  it("stacks provider tokens per day, sorted ascending", () => {
    const grouped = groupUsageByPeriod(
      [
        { date: "2026-12-02", provider: "openai", model: "gpt", request_count: 2, input_tokens: 1200, output_tokens: 300 },
        { date: "2026-12-01", provider: "gemini", model: "flash", request_count: 1, input_tokens: 500, output_tokens: 100 },
        { date: "2026-12-02", provider: "openai", model: "mini", request_count: 3, input_tokens: 800, output_tokens: 200 },
        { date: "2026-12-02", provider: "claude", model: "sonnet", request_count: 1, input_tokens: 10, output_tokens: 5 },
      ],
      "day",
    );
    expect(grouped).toEqual([
      { bucket: "2026-12-01", Gemini: 600, OpenAI: 0, Claude: 0, Other: 0 },
      { bucket: "2026-12-02", Gemini: 0, OpenAI: 2500, Claude: 15, Other: 0 },
    ]);
  });

  it("folds unknown providers into Other and renders a rolling 28-day month view (owner 2026-12-18)", () => {
    const grouped = groupUsageByPeriod(
      [
        { date: "2026-11-03", provider: "mystery", model: "m", request_count: 1, input_tokens: 7, output_tokens: 0 },
        { date: "2026-11-15", provider: "anthropic", model: "c", request_count: 1, input_tokens: 0, output_tokens: 9 },
      ],
      "month",
      "2026-11-18",
    );
    // Owner request 2026-12-18 (HCI default): month mode is a ROLLING 28-day
    // window of 4 fixed 7-day chunks ENDING at the anchor (2026-10-22 →
    // 2026-11-18), oldest → newest, 0-filled.
    expect(grouped).toHaveLength(4);
    const byBucket = new Map(grouped.map((bucket) => [bucket.bucket, bucket]));
    expect(byBucket.get("29/10–04/11")).toEqual({ bucket: "29/10–04/11", Gemini: 0, OpenAI: 0, Claude: 0, Other: 7 });
    expect(byBucket.get("12/11–18/11")).toEqual({ bucket: "12/11–18/11", Gemini: 0, OpenAI: 0, Claude: 9, Other: 0 });
    expect(byBucket.get("22/10–28/10")).toEqual({ bucket: "22/10–28/10", Gemini: 0, OpenAI: 0, Claude: 0, Other: 0 });
  });

  it("anchors the week view on the picked day, 0-filled (owner 2026-12-18)", () => {
    const grouped = groupUsageByPeriod(
      [{ date: "2026-12-20", provider: "openai", model: "gpt", request_count: 1, input_tokens: 100, output_tokens: 50 }],
      "week",
      "2026-12-18",
    );
    expect(grouped).toHaveLength(7);
    expect(grouped[0].bucket).toBe("2026-12-18");
    expect(grouped[2].bucket).toBe("2026-12-20");
    expect(grouped[2].OpenAI).toBe(150);
    expect(grouped[6].bucket).toBe("2026-12-24");
    expect(grouped[6].OpenAI).toBe(0);
  });

  it("formats tokens as K/M (F08-C6)", () => {
    expect(formatTokens(950)).toBe("950");
    expect(formatTokens(12_500)).toBe("12.5K");
    expect(formatTokens(10_400_000)).toBe("10.4M");
    expect(formatTokens(2_000_000)).toBe("2M");
  });
});

describe("export notes builders (F10)", () => {
  const bundle: ExportBundle = {
    exported_at: "2026-12-12T08:00:00.000Z",
    highlights: [
      {
        id: "00000000-0000-0000-0000-000000000001",
        page_url: "https://vnexpress.net/a",
        highlighted_text: "Đoạn văn có dấu tiếng Việt 🎉",
        user_note: "Nhớ lại chương 2",
        color: "yellow",
        version: 1,
        is_deleted: false,
        created_at: "2026-12-11T10:00:00Z",
        updated_at: "2026-12-11T10:00:00Z",
      },
    ],
    conversations: [
      {
        title: "Giải thích <b>thuật ngữ</b>",
        page_url: "https://vnexpress.net/a",
        page_title: "Bài viết",
        messages: [
          { sender_role: "user", content: "Giải thích giúp tôi", created_at: "2026-12-11T10:01:00Z" },
          { sender_role: "assistant", content: "Đây là giải thích & kết luận.", created_at: "2026-12-11T10:01:05Z" },
        ],
      },
    ],
    history: [
      {
        id: "00000000-0000-0000-0000-000000000002",
        page_url: "https://example.com/b",
        page_title: "Trang | có ký tự đặc biệt",
        cached_summary: null,
        reading_time_seconds: 90,
        visited_at: "2026-12-11T16:30:00Z",
      },
    ],
  };

  it("markdown contains all three sections verbatim", () => {
    const md = buildMarkdown(bundle);
    expect(md).toMatch(/## Highlights \(1\)/);
    expect(md).toMatch(/## Hội thoại \(1\)/);
    expect(md).toMatch(/## Lịch sử đọc \(1\)/);
    expect(md).toContain("Đoạn văn có dấu tiếng Việt 🎉");
    expect(md).toContain("Trang \\| có ký tự đặc biệt"); // table pipe escaped
  });

  it("json round-trips and only contains user data", () => {
    const parsed = JSON.parse(buildJson(bundle)) as ExportBundle;
    expect(parsed.highlights).toHaveLength(1);
    expect(parsed.conversations[0].messages).toHaveLength(2);
    expect(JSON.stringify(parsed)).not.toMatch(/token|cookie|authorization|bearer/i);
  });

  it("printable HTML escapes HTML-unsafe content (F10-C10)", () => {
    const html = buildPrintableHtml(bundle);
    expect(html).toContain('charset="utf-8"');
    expect(html).toContain("&lt;b&gt;thuật ngữ&lt;/b&gt;");
    expect(html).toContain("giải thích &amp; kết luận");
    expect(html).not.toContain("<b>thuật ngữ");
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
