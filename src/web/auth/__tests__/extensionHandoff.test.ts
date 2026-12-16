/**
 * FE-37 portal-side handoff unit tests (ui/web-dashboard.md §2.6).
 *
 *  - detection: pong within the window → extension id; silence → null (the
 *    portal then HIDES the handoff UI — "extension chưa cài" scenario);
 *  - primary delivery: `chrome.runtime.sendMessage(EXTENSION_ID, …)` with
 *    the handoff payload, resolved by `{ ok: true }`;
 *  - fallback URL: `chrome-extension://<id>/src/extension/handoff/index.html#access=…`;
 *  - full attempt outcomes for the login page (sent / fallback / null);
 *  - TOKENS ARE NEVER LOGGED.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  attemptHandoffToExtension,
  buildHandoffFallbackUrl,
  detectExtension,
  notifyExtensionLogout,
  notifyExtensionSettingsChanged,
  sendTokenHandoff,
} from "@/web/auth/extensionHandoff";
import { purgeTokens, setTokens } from "@/web/auth/tokenStore";

const ACCESS = "portal-access-token";
const REFRESH = "portal-refresh-token";

/**
 * NOTE (jsdom quirk): jsdom delivers same-window postMessage events with
 * `event.origin === ""`, so a real round-trip can never pass the portal's
 * origin validation. We dispatch the pong as a synthetic MessageEvent with
 * the correct origin — exactly what a browser produces.
 */
function pongListener(extensionId: string): () => void {
  const handler = (event: MessageEvent): void => {
    const data = event.data as { type?: string } | null;
    if (data?.type !== "READHEAD_EXTENSION_PING") return;
    window.dispatchEvent(
      new MessageEvent("message", {
        origin: window.location.origin,
        source: window,
        data: { type: "READHEAD_EXTENSION_PONG", extensionId },
      }),
    );
  };
  window.addEventListener("message", handler);
  return () => window.removeEventListener("message", handler);
}

beforeEach(() => {
  vi.stubGlobal(
    "chrome",
    { runtime: { sendMessage: vi.fn().mockResolvedValue({ ok: true }) } },
  );
  purgeTokens();
  localStorage.removeItem("readhead_web_refresh");
  setTokens(ACCESS, REFRESH);
});

afterEach(() => {
  purgeTokens();
  localStorage.removeItem("readhead_web_refresh");
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("detectExtension (handshake, §2.6)", () => {
  it("resolves null when no content script answers", async () => {
    await expect(detectExtension(20)).resolves.toBeNull();
  });

  it("resolves the extension id from a pong", async () => {
    const stop = pongListener("ext-abc-123");
    try {
      await expect(detectExtension(500)).resolves.toBe("ext-abc-123");
    } finally {
      stop();
    }
  });
});

describe("sendTokenHandoff (primary path)", () => {
  it("sends the payload to the extension id and resolves true on ok", async () => {
    const sent = await sendTokenHandoff("ext-1", {
      access_token: ACCESS,
      refresh_token: REFRESH,
      expires_in: 3600,
    });
    expect(sent).toBe(true);
    expect(chrome.runtime.sendMessage).toHaveBeenCalledWith("ext-1", {
      type: "READHEAD_TOKEN_HANDOFF",
      access_token: ACCESS,
      refresh_token: REFRESH,
      expires_in: 3600,
    });
  });

  it("resolves false when the channel is absent or the reply is not ok", async () => {
    vi.stubGlobal("chrome", {});
    await expect(
      sendTokenHandoff("ext-1", { access_token: ACCESS, refresh_token: REFRESH, expires_in: 3600 }),
    ).resolves.toBe(false);
    vi.stubGlobal("chrome", { runtime: { sendMessage: vi.fn().mockResolvedValue({ ok: false }) } });
    await expect(
      sendTokenHandoff("ext-1", { access_token: ACCESS, refresh_token: REFRESH, expires_in: 3600 }),
    ).resolves.toBe(false);
  });

  it("resolves false when sendMessage rejects (wrong id / rejected handoff)", async () => {
    vi.stubGlobal("chrome", { runtime: { sendMessage: vi.fn().mockRejectedValue(new Error("port closed")) } });
    await expect(
      sendTokenHandoff("ext-x", { access_token: ACCESS, refresh_token: REFRESH, expires_in: 3600 }),
    ).resolves.toBe(false);
  });

  it("degrades to false when sendMessage NEVER settles (real-E2E 2026-12-09: Chromium does not deliver externally_connectable messages to unpacked --load-extension extensions — the promise hung and froze the login page)", async () => {
    vi.useFakeTimers();
    vi.stubGlobal("chrome", {
      runtime: { sendMessage: vi.fn(() => new Promise<never>(() => undefined)) },
    });
    const pending = sendTokenHandoff("ext-1", {
      access_token: ACCESS,
      refresh_token: REFRESH,
      expires_in: 3600,
    });
    const expectation = expect(pending).resolves.toBe(false);
    await vi.advanceTimersByTimeAsync(3_000);
    await expectation;
  });
});

describe("buildHandoffFallbackUrl (§2.6 fallback)", () => {
  it("embeds the tokens in the fragment of the web-accessible page", () => {
    const url = buildHandoffFallbackUrl("ext-9", {
      access_token: ACCESS,
      refresh_token: REFRESH,
      expires_in: 3600,
    });
    expect(
      url.startsWith(
        "chrome-extension://ext-9/src/extension/handoff/index.html#",
      ),
    ).toBe(true);
    const fragment = new URLSearchParams(url.split("#")[1]);
    expect(fragment.get("access")).toBe(ACCESS);
    expect(fragment.get("refresh")).toBe(REFRESH);
    expect(fragment.get("expires_in")).toBe("3600");
  });
});

describe("attemptHandoffToExtension (login-page outcomes)", () => {
  it("returns null without session tokens", async () => {
    purgeTokens();
    await expect(attemptHandoffToExtension(20)).resolves.toBeNull();
  });

  it("returns null when the extension is not detected (handoff UI hidden)", async () => {
    await expect(attemptHandoffToExtension(20)).resolves.toBeNull();
  });

  it("returns sent when the extension verifies the handoff", async () => {
    const stop = pongListener("ext-ok");
    try {
      await expect(attemptHandoffToExtension(500)).resolves.toEqual({
        outcome: "sent",
        extensionId: "ext-ok",
      });
    } finally {
      stop();
    }
  });

  it("returns a fallback URL when delivery fails with the extension present", async () => {
    const stop = pongListener("ext-fallback");
    try {
      vi.stubGlobal("chrome", {
        runtime: { sendMessage: vi.fn().mockRejectedValue(new Error("port closed")) },
      });
      const result = await attemptHandoffToExtension(500);
      expect(result?.outcome).toBe("fallback");
      if (result?.outcome === "fallback") {
        expect(result.fallbackUrl).toContain(
          "chrome-extension://ext-fallback/src/extension/handoff/index.html#",
        );
      }
    } finally {
      stop();
    }
  });
});

describe("security: tokens are never logged", () => {
  it("no console method receives the token values during a full attempt", async () => {
    const consoleSpies = ["log", "info", "warn", "error", "debug"].map((method) =>
      vi.spyOn(console, method as "log").mockImplementation(() => undefined),
    );
    const stop = pongListener("ext-ok");
    try {
      await attemptHandoffToExtension(500);
      for (const spy of consoleSpies) {
        for (const call of spy.mock.calls) {
          for (const arg of call) {
            expect(String(arg)).not.toContain(ACCESS);
            expect(String(arg)).not.toContain(REFRESH);
          }
        }
      }
    } finally {
      stop();
      vi.restoreAllMocks();
    }
  });
});

describe("portal → extension notifications (L8/L3)", () => {
  it("notifyExtensionLogout sends the account id and the reason", async () => {
    const stop = pongListener("ext-id");
    await expect(notifyExtensionLogout("user-42", "account-deleted")).resolves.toBe(true);
    stop();
    const send = (globalThis as unknown as { chrome: { runtime: { sendMessage: ReturnType<typeof vi.fn> } } })
      .chrome.runtime.sendMessage;
    expect(send).toHaveBeenCalledWith("ext-id", {
      type: "READHEAD_LOGOUT",
      reason: "account-deleted",
      user_id: "user-42",
    });
    // Never carries tokens.
    expect(JSON.stringify(send.mock.calls)).not.toContain(ACCESS);
    expect(JSON.stringify(send.mock.calls)).not.toContain(REFRESH);
  });

  it("notifyExtensionSettingsChanged sends the settings ping", async () => {
    const stop = pongListener("ext-id");
    await expect(notifyExtensionSettingsChanged()).resolves.toBe(true);
    stop();
    const send = (globalThis as unknown as { chrome: { runtime: { sendMessage: ReturnType<typeof vi.fn> } } })
      .chrome.runtime.sendMessage;
    expect(send).toHaveBeenCalledWith("ext-id", { type: "READHEAD_SETTINGS_CHANGED" });
  });

  it("resolves false without an installed extension", async () => {
    await expect(notifyExtensionLogout("user-42", "logout")).resolves.toBe(false);
  });

  it("resolves false when the extension rejects the message", async () => {
    vi.stubGlobal("chrome", { runtime: { sendMessage: vi.fn().mockRejectedValue(new Error("x")) } });
    const stop = pongListener("ext-id");
    await expect(notifyExtensionSettingsChanged()).resolves.toBe(false);
    stop();
  });
});
