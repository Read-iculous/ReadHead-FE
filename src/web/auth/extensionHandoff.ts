/**
 * FE-37 Web Portal → extension token handoff (ui/web-dashboard.md §2.6).
 *
 * After a successful sign-in (or via the "Kết nối với extension" button),
 * the portal hands its fresh token pair to the extension:
 *
 *  1. Primary: detect the extension with a `window.postMessage` handshake
 *     answered by the portal content script (origin-checked), then
 *     `chrome.runtime.sendMessage(EXTENSION_ID, READHEAD_TOKEN_HANDOFF…)`
 *     — available on the page because the manifest declares
 *     `externally_connectable` for this origin.
 *  2. Fallback: if the message cannot be delivered, navigate to
 *     `chrome-extension://<id>/src/extension/handoff/index.html#…`
 *     (web-accessible, portal origin only) — the page reads the fragment,
 *     stores the session and closes the tab.
 *
 * Security (§2.6 caveat, mirrored in the UI copy): tokens travel through
 * first-party portal JS — acceptable because the handoff ONLY happens
 * after an explicit successful sign-in by the user in this session, never
 * on page load. Token values are never logged.
 */
import { getAccessToken, getRefreshToken } from "./tokenStore";

const PING_TYPE = "READHEAD_EXTENSION_PING";
const PONG_TYPE = "READHEAD_EXTENSION_PONG";

/** Minimal `chrome.runtime` surface exposed by `externally_connectable`. */
interface ExternalChromeRuntime {
  sendMessage: (extensionId: string, message: unknown) => Promise<unknown>;
}

function externalChrome(): ExternalChromeRuntime | null {
  const candidate = (window as unknown as { chrome?: { runtime?: ExternalChromeRuntime } })
    .chrome?.runtime;
  return candidate && typeof candidate.sendMessage === "function" ? candidate : null;
}

/**
 * Handshake detection (§2.6): pings the content script; `null` means the
 * extension is not installed (or its version predates the handshake) — the
 * portal then HIDES the handoff UI and shows install guidance instead.
 */
export function detectExtension(timeoutMs = 800): Promise<string | null> {
  return new Promise((resolve) => {
    if (typeof window === "undefined") {
      resolve(null);
      return;
    }
    let settled = false;
    const finish = (value: string | null): void => {
      if (settled) return;
      settled = true;
      window.removeEventListener("message", onMessage);
      window.clearTimeout(timer);
      resolve(value);
    };
    const onMessage = (event: MessageEvent): void => {
      if (event.origin !== window.location.origin) return;
      const data = event.data as { type?: unknown; extensionId?: unknown } | null;
      if (!data || data.type !== PONG_TYPE || typeof data.extensionId !== "string") return;
      finish(data.extensionId);
    };
    const timer = window.setTimeout(() => finish(null), timeoutMs);
    window.addEventListener("message", onMessage);
    window.postMessage({ type: PING_TYPE }, window.location.origin);
  });
}

/**
 * Primary path: `chrome.runtime.sendMessage(EXTENSION_ID, …)`. Resolves
 * `true` only when the extension answered `{ ok: true }` (tokens stored +
 * verified). Never logs the payload.
 *
 * Real-E2E UPDATE (2026-12-11, probe-f07-extension-handoff.mjs): current
 * Chromium DOES deliver `externally_connectable` messages to unpacked
 * `--load-extension` extensions — the primary path now succeeds (~0.5s to a
 * verified extension session). The 2026-12-09 hang no longer reproduces, but
 * the timeout guard STAYS: on a browser where delivery hangs the login page
 * must degrade to the fallback URL path instead of freezing the user.
 */
const SEND_TIMEOUT_MS = 3_000;

export async function sendTokenHandoff(
  extensionId: string,
  payload: {
    access_token: string;
    refresh_token: string;
    expires_in: number;
  },
): Promise<boolean> {
  const runtime = externalChrome();
  if (!runtime) return false;
  const attempt = (async (): Promise<boolean> => {
    try {
      const response = (await runtime.sendMessage(extensionId, {
        type: "READHEAD_TOKEN_HANDOFF",
        ...payload,
      })) as { ok?: unknown } | undefined;
      return response?.ok === true;
    } catch {
      // wrong extension id, listener absent, or the handoff was rejected
      return false;
    }
  })();
  return Promise.race([
    attempt,
    new Promise<boolean>((resolve) => window.setTimeout(() => resolve(false), SEND_TIMEOUT_MS)),
  ]);
}

/**
 * Fallback URL (§2.6): `chrome-extension://<id>/src/extension/handoff/index.html#access=…&…`.
 * The fragment never reaches any server; the extension page consumes it and
 * closes the tab.
 */
export function buildHandoffFallbackUrl(
  extensionId: string,
  payload: { access_token: string; refresh_token: string; expires_in: number },
): string {
  const fragment = new URLSearchParams({
    access: payload.access_token,
    refresh: payload.refresh_token,
    expires_in: String(payload.expires_in),
  }).toString();
  return `chrome-extension://${extensionId}/src/extension/handoff/index.html#${fragment}`;
}

export interface HandoffAttemptResult {
  /** "sent" — extension verified the handoff. */
  outcome: "sent";
  extensionId: string;
  /** Fallback: extension present but the message could not be delivered. */
}
export interface HandoffFallbackResult {
  outcome: "fallback";
  extensionId: string;
  fallbackUrl: string;
}

/**
 * Full attempt using the CURRENT portal session tokens. Returns `null` when
 * the extension is not detected (portal hides the handoff UI, §2.6) and a
 * fallback URL when the extension is present but the message failed.
 * Never logs tokens.
 */
export async function attemptHandoffToExtension(
  timeoutMs?: number,
): Promise<HandoffAttemptResult | HandoffFallbackResult | null> {
  const access = getAccessToken();
  const refresh = getRefreshToken();
  if (!access || !refresh) return null;
  const payload = { access_token: access, refresh_token: refresh, expires_in: 3600 };
  const extensionId = await detectExtension(timeoutMs);
  if (!extensionId) return null;
  if (await sendTokenHandoff(extensionId, payload)) {
    return { outcome: "sent", extensionId };
  }
  return {
    outcome: "fallback",
    extensionId,
    fallbackUrl: buildHandoffFallbackUrl(extensionId, payload),
  };
}

/**
 * L8/L3 portal → extension notifications over the same trusted channel.
 * Best-effort and bounded: no extension, an old build or a hung delivery
 * all resolve `false` without blocking the portal flow.
 */
export type ExtensionLogoutReason = "logout" | "password-changed" | "account-deleted";

const NOTIFY_TIMEOUT_MS = 1_500;

async function notifyExtension(message: Record<string, unknown>): Promise<boolean> {
  const runtime = externalChrome();
  if (!runtime) return false;
  const extensionId = await detectExtension();
  if (!extensionId) return false;
  const attempt = (async (): Promise<boolean> => {
    try {
      const response = (await runtime.sendMessage(extensionId, message)) as
        | { ok?: unknown }
        | undefined;
      return response?.ok === true;
    } catch {
      return false;
    }
  })();
  return Promise.race([
    attempt,
    new Promise<boolean>((resolve) => window.setTimeout(() => resolve(false), NOTIFY_TIMEOUT_MS)),
  ]);
}

/**
 * The portal session of `userId` ended on purpose (sign-out, account
 * deletion, first password set). The extension shares that server session,
 * so it signs out too — unless it is signed in as another account.
 */
export function notifyExtensionLogout(
  userId: string | null | undefined,
  reason: ExtensionLogoutReason,
): Promise<boolean> {
  return notifyExtension({
    type: "READHEAD_LOGOUT",
    reason,
    ...(userId ? { user_id: userId } : {}),
  });
}

/** Settings were saved on the portal — the extension refreshes its cache now. */
export function notifyExtensionSettingsChanged(): Promise<boolean> {
  return notifyExtension({ type: "READHEAD_SETTINGS_CHANGED" });
}
