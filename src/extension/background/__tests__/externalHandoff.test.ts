/**
 * FE-37 external handoff receiver tests (Spec v2 §2.6 scenarios).
 *
 *  - message from a WRONG origin → ignored silently (no response, no
 *    storage write, no broadcast);
 *  - non-handoff message types → ignored silently;
 *  - valid portal handoff → tokens stored, verified via /users/me, one
 *    AUTH_HANDOFF_COMPLETED broadcast, `{ ok: true, user_id }` response.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installChromeMock, uninstallChromeMock, type ChromeMockHandles } from "@/tests/chromeMock";

const { apiMock } = vi.hoisted(() => ({ apiMock: vi.fn<() => Promise<unknown>>() }));

vi.mock("@/shared/services/apiClient", () => ({
  api: apiMock,
  purgeInflightRequests: vi.fn(),
  ApiError: class MockApiError extends Error {
    readonly status: number;
    constructor(status: number) {
      super(`mock-${status}`);
      this.name = "ApiError";
      this.status = status;
    }
  },
}));

import {
  PORTAL_ORIGIN,
  broadcastHandoffComplete,
  handleExternalHandoff,
  handlePortalControl,
  isTrustedPortalSender,
  senderOrigin,
} from "@/extension/background/externalHandoff";
import { getAccessToken, getRefreshToken, purgeSession } from "@/shared/services/extensionTokenStore";
import { getIdentityStore } from "@/shared/services/identity";

const ACCESS = "external-access-token";
const REFRESH = "external-refresh-token";

let handles: ChromeMockHandles;

function handoffBroadcasts(): unknown[] {
  return handles.sentMessages
    .map((entry) => entry.message)
    .filter((message) => (message as { type?: string })?.type === "AUTH_HANDOFF_COMPLETED");
}

function portalSender(): chrome.runtime.MessageSender {
  return { url: `${PORTAL_ORIGIN}/login` };
}

function payload() {
  return {
    type: "READHEAD_TOKEN_HANDOFF",
    access_token: ACCESS,
    refresh_token: REFRESH,
    expires_in: 900,
  };
}

beforeEach(() => {
  handles = installChromeMock();
  apiMock.mockReset();
  purgeSession();
  localStorage.removeItem("readhead_ext_refresh");
  apiMock.mockResolvedValue({ id: "user-42", email: "u@test.dev" });
  void getIdentityStore().clear();
});

afterEach(() => {
  uninstallChromeMock();
});

describe("sender validation", () => {
  it("accepts only the Web Portal origin", () => {
    expect(isTrustedPortalSender(portalSender())).toBe(true);
    expect(isTrustedPortalSender({ url: "https://evil.example/login" })).toBe(false);
    expect(isTrustedPortalSender({ url: "http://localhost:9999/login" })).toBe(false);
  });

  it("tolerates a missing/unparseable sender url", () => {
    expect(senderOrigin({})).toBeNull();
    expect(senderOrigin({ url: "not a url" })).toBeNull();
    expect(isTrustedPortalSender({})).toBe(false);
  });
});

describe("handleExternalHandoff", () => {
  it("ignores messages from foreign origins silently", async () => {
    const result = await handleExternalHandoff(payload(), {
      url: "https://evil.example/login",
    });
    expect(result).toBeNull();
    expect(apiMock).not.toHaveBeenCalled();
    expect(getAccessToken()).toBeNull();
    expect(handles.sentMessages).toHaveLength(0);
  });

  it("ignores unknown message types even from the portal", async () => {
    const result = await handleExternalHandoff({ type: "OTHER" }, portalSender());
    expect(result).toBeNull();
    expect(apiMock).not.toHaveBeenCalled();
    expect(getAccessToken()).toBeNull();
    expect(handles.sentMessages).toHaveLength(0);
  });

  it("applies a valid handoff: verify + broadcast + ok response", async () => {
    const result = await handleExternalHandoff(payload(), portalSender());
    expect(result).toEqual({ ok: true, user_id: "user-42" });
    expect(apiMock).toHaveBeenCalledWith("/users/me", { bearer: ACCESS });
    expect(getAccessToken()).toBe(ACCESS);
    expect(await getRefreshToken()).toBe(REFRESH);
    // Exactly one AUTH_HANDOFF_COMPLETED broadcast with the verified id only.
    const broadcasts = handoffBroadcasts();
    expect(broadcasts).toHaveLength(1);
    expect(broadcasts[0]).toEqual({ type: "AUTH_HANDOFF_COMPLETED", user_id: "user-42" });
  });

  it("answers ok:false when the verify fails (invalid tokens)", async () => {
    apiMock.mockRejectedValue(new Error("offline"));
    const result = await handleExternalHandoff(payload(), portalSender());
    expect(result).toEqual({ ok: false, error: "HANDOFF_FAILED" });
  });

  it("is idempotent: a duplicate handoff still ends in one session", async () => {
    await handleExternalHandoff(payload(), portalSender());
    const second = await handleExternalHandoff(payload(), portalSender());
    expect(second).toEqual({ ok: true, user_id: "user-42" });
    expect(await getRefreshToken()).toBe(REFRESH);
  });
});

describe("broadcastHandoffComplete", () => {
  it("sends the internal broadcast without throwing on a callback-style channel", () => {
    expect(() => broadcastHandoffComplete("user-42")).not.toThrow();
    expect(handoffBroadcasts()).toEqual([
      { type: "AUTH_HANDOFF_COMPLETED", user_id: "user-42" },
    ]);
  });
});

describe("portal control messages (L8/L3)", () => {
  function purgeBroadcasts(): unknown[] {
    return handles.sentMessages
      .map((entry) => entry.message)
      .filter((message) => (message as { type?: string })?.type === "ACTION_PURGE_SESSION");
  }

  it("ignores a logout from a foreign origin silently", async () => {
    await getIdentityStore().write({ userId: "user-42" });
    const result = await handlePortalControl(
      { type: "READHEAD_LOGOUT", user_id: "user-42" },
      { url: "https://evil.example/" },
    );
    expect(result).toBeNull();
    await expect(getIdentityStore().read()).resolves.toMatchObject({ userId: "user-42" });
    expect(purgeBroadcasts()).toHaveLength(0);
  });

  it("leaves the extension alone when ANOTHER account signed out of the portal", async () => {
    await getIdentityStore().write({ userId: "user-42" });
    const result = await handlePortalControl(
      { type: "READHEAD_LOGOUT", user_id: "someone-else" },
      portalSender(),
    );
    expect(result).toEqual({ ok: true, action: "ignored" });
    await expect(getIdentityStore().read()).resolves.toMatchObject({ userId: "user-42" });
  });

  it("signs the extension out when its own account signed out of the portal", async () => {
    await handleExternalHandoff(payload(), portalSender()); // user-42 signed in
    const result = await handlePortalControl(
      { type: "READHEAD_LOGOUT", user_id: "user-42", reason: "account-deleted" },
      portalSender(),
    );
    expect(result).toEqual({ ok: true, action: "signed-out" });
    await expect(getIdentityStore().read()).resolves.toBeNull();
    expect(getAccessToken()).toBeNull();
    expect(await getRefreshToken()).toBeNull();
    expect(purgeBroadcasts()).toEqual([
      { type: "ACTION_PURGE_SESSION", reason: "logout", storageDone: true },
    ]);
  });

  it("maps a portal password change to the password-reset purge", async () => {
    await getIdentityStore().write({ userId: "user-42" });
    await handlePortalControl(
      { type: "READHEAD_LOGOUT", user_id: "user-42", reason: "password-changed" },
      portalSender(),
    );
    expect(purgeBroadcasts()).toEqual([
      { type: "ACTION_PURGE_SESSION", reason: "password-reset", storageDone: true },
    ]);
  });

  it("answers unchanged when the extension is already signed out", async () => {
    const result = await handlePortalControl({ type: "READHEAD_LOGOUT" }, portalSender());
    expect(result).toEqual({ ok: true, action: "unchanged" });
  });

  it("refreshes the settings cache when the portal saved settings", async () => {
    await getIdentityStore().write({ userId: "user-42" });
    apiMock.mockResolvedValue({ id: "settings", proactive_enabled: false });
    const result = await handlePortalControl({ type: "READHEAD_SETTINGS_CHANGED" }, portalSender());
    expect(result).toEqual({ ok: true, action: "refreshed" });
    expect(apiMock).toHaveBeenCalledWith("/users/me/settings");
  });

  it("is not a control message → null (the handoff path decides)", async () => {
    await expect(handlePortalControl(payload(), portalSender())).resolves.toBeNull();
  });
});
