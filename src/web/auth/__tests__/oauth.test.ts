/**
 * OAuth module tests (Spec v2 §1/§2 — feature-audit F3): CSRF state issue /
 * validate / consume roundtrip, the GitHub authorize URL contract (client id,
 * redirect uri, scope, state), the popup-handoff message guard, and the new
 * authFlowMessage mappings (EMAIL_NOT_VERIFIED, SERVICE_DEGRADED,
 * OAUTH_EMAIL_MISSING, OAUTH_STATE_MISMATCH).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  buildGitHubAuthorizeUrl,
  consumeOAuthState,
  createOAuthState,
  exchangeGitHubCode,
  isOAuthCodeMessage,
  peekOAuthState,
} from "@/web/auth/oauth";
import { authFlowMessage } from "@/web/lib/errorMessages";
// errorMessages resolves through i18next — initialize the shared instance.
import "@/shared/i18n";

const mocks = vi.hoisted(() => ({
  apiEnvelope: vi.fn(),
}));

vi.mock("@/shared/services/apiClient", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/shared/services/apiClient")>();
  return { ...actual, apiEnvelope: mocks.apiEnvelope };
});

beforeEach(() => {
  mocks.apiEnvelope.mockReset();
});

afterEach(() => {
  sessionStorage.clear();
});

describe("OAuth CSRF state", () => {
  it("issues → peeks → consumes exactly once", () => {
    const state = createOAuthState();
    expect(state).toMatch(/^[0-9a-f]{32}$/);
    expect(peekOAuthState(state)).toBe(true);
    expect(consumeOAuthState(state)).toBe(true);
    expect(peekOAuthState(state)).toBe(false);
    expect(consumeOAuthState(state)).toBe(false); // replay rejected
  });

  it("rejects a wrong or missing state (CSRF guard)", () => {
    createOAuthState();
    expect(consumeOAuthState("deadbeef")).toBe(false);
    expect(consumeOAuthState(null)).toBe(false);
  });

  it("buildGitHubAuthorizeUrl carries client id, our callback, scope and state", () => {
    const url = new URL(buildGitHubAuthorizeUrl("abc123"));
    expect(url.origin).toBe("https://github.com");
    expect(url.pathname).toBe("/login/oauth/authorize");
    expect(url.searchParams.get("client_id")).toBeTruthy();
    expect(url.searchParams.get("redirect_uri")).toBe(
      `${window.location.origin}/oauth/github/callback`,
    );
    expect(url.searchParams.get("scope")).toBe("read:user user:email");
    expect(url.searchParams.get("state")).toBe("abc123");
  });
});

describe("popup handoff message guard", () => {
  it("accepts only well-formed code messages", () => {
    expect(
      isOAuthCodeMessage({ type: "READHEAD_OAUTH_CODE", provider: "github", code: "c", state: "s" }),
    ).toBe(true);
    expect(isOAuthCodeMessage({ type: "OTHER", provider: "github", code: "c", state: "s" })).toBe(false);
    expect(isOAuthCodeMessage({ type: "READHEAD_OAUTH_CODE", provider: "google" })).toBe(false);
    expect(isOAuthCodeMessage(null)).toBe(false);
    expect(isOAuthCodeMessage("attack")).toBe(false);
  });
});

describe("authFlowMessage — OAuth + verify mappings", () => {
  it("maps the new codes to Vietnamese copy", () => {
    const view = (code: string, status = 403): Parameters<typeof authFlowMessage>[0] =>
      ({ status, code, detail: "raw-be-detail", field: null });
    expect(authFlowMessage(view("EMAIL_NOT_VERIFIED"))).toMatch(/xác thực email/);
    expect(authFlowMessage(view("SERVICE_DEGRADED", 503))).toMatch(/chưa được cấu hình/);
    expect(authFlowMessage(view("OAUTH_EMAIL_MISSING", 400))).toMatch(/email xác thực/);
    expect(authFlowMessage(view("OAUTH_STATE_MISMATCH", 400))).toMatch(/không hợp lệ/);
  });
});

describe("exchangeGitHubCode", () => {
  it("fills the token store from the envelope (like the password form)", async () => {
    mocks.apiEnvelope.mockResolvedValue({
      data: { access_token: "a-1", refresh_token: "r-1", token_type: "bearer", expires_in: 3600 },
    });
    await exchangeGitHubCode("code-1");
    expect(mocks.apiEnvelope).toHaveBeenCalledWith(
      "/auth/oauth/github",
      expect.objectContaining({ method: "POST", public: true, json: { code: "code-1" } }),
    );
    expect(localStorage.getItem("readhead_web_refresh")).toBe("r-1");
  });
});
