/**
 * FE-37 external token handoff receiver (Spec v2 §2.6).
 *
 * The Web Portal (declared via manifest `externally_connectable`) sends
 * `{ type: 'READHEAD_TOKEN_HANDOFF', access_token, refresh_token, expires_in }`
 * through `chrome.runtime.sendMessage(EXTENSION_ID, …)` right after a
 * successful sign-in. The worker validates the SENDER ORIGIN, applies the
 * handoff (`extensionTokenStore`: access in-memory, refresh into
 * `chrome.storage.local`), verifies the session with `GET /users/me`, and
 * broadcasts `AUTH_HANDOFF_COMPLETED` so the onboarding Auth step continues.
 *
 * L8/L3 (2026-12-16) — the same trusted channel also carries:
 *  - `{ type: 'READHEAD_LOGOUT', user_id?, reason? }` — the portal signed
 *    out, changed the password or deleted the account: the extension signs
 *    out too (only when `user_id` is absent or matches its own identity).
 *  - `{ type: 'READHEAD_SETTINGS_CHANGED' }` — the portal saved settings:
 *    the worker refreshes the settings cache right away.
 *  A verified handoff for ANOTHER account now purges the previous account's
 *  local data and switches the identity in the worker (no panel needed).
 *
 * Security contract:
 *  - Messages from any origin OTHER than the portal are IGNORED SILENTLY —
 *    no response, no state change, no log (Spec v2 scenario).
 *  - Only this exact message type is accepted; unknown types are dropped.
 *  - Token values are never logged; the response carries only the verified
 *    user id / a plain error string.
 */
import { ApiError } from "@/shared/services/apiClient";
import {
  applyHandoff,
  type TokenHandoffPayload,
} from "@/shared/services/extensionTokenStore";
import { WEB_PORTAL_URL } from "@/shared/services/config";
import { getIdentityStore } from "@/shared/services/identity";
import type { PurgeReason } from "@/shared/services/sessionPurgeService";
import { adoptHandoffIdentity, refreshSettingsCache, signOutExtension } from "./accountSync";

/** Origin the manifest `externally_connectable.matches` entry declares. */
export const PORTAL_ORIGIN = WEB_PORTAL_URL.replace(/\/$/, "");

export type ExternalHandoffResponse =
  | { ok: true; user_id: string }
  | { ok: false; error: string };

export interface PortalLogoutMessage {
  type: "READHEAD_LOGOUT";
  /** The portal account that signed out — another account is left alone. */
  user_id?: string;
  reason?: "logout" | "password-changed" | "account-deleted";
}

export interface PortalSettingsChangedMessage {
  type: "READHEAD_SETTINGS_CHANGED";
}

export type PortalControlResponse = { ok: true; action: "signed-out" | "ignored" | "refreshed" | "unchanged" };

export function isPortalLogoutMessage(message: unknown): message is PortalLogoutMessage {
  return (
    typeof message === "object" &&
    message !== null &&
    (message as { type?: unknown }).type === "READHEAD_LOGOUT"
  );
}

export function isPortalSettingsChangedMessage(
  message: unknown,
): message is PortalSettingsChangedMessage {
  return (
    typeof message === "object" &&
    message !== null &&
    (message as { type?: unknown }).type === "READHEAD_SETTINGS_CHANGED"
  );
}

function purgeReasonFor(reason: PortalLogoutMessage["reason"]): PurgeReason {
  return reason === "password-changed" ? "password-reset" : "logout";
}

/**
 * Portal control messages (L8/L3). `null` → not a control message or not
 * from the portal: ignore silently, exactly like a foreign handoff.
 */
export async function handlePortalControl(
  message: unknown,
  sender: chrome.runtime.MessageSender,
): Promise<PortalControlResponse | null> {
  if (!isTrustedPortalSender(sender)) return null;
  if (isPortalLogoutMessage(message)) {
    const identity = await getIdentityStore().read();
    if (!identity) return { ok: true, action: "unchanged" };
    if (typeof message.user_id === "string" && message.user_id !== identity.userId) {
      return { ok: true, action: "ignored" }; // a different account signed out
    }
    await signOutExtension(purgeReasonFor(message.reason));
    return { ok: true, action: "signed-out" };
  }
  if (isPortalSettingsChangedMessage(message)) {
    return { ok: true, action: (await refreshSettingsCache()) ? "refreshed" : "unchanged" };
  }
  return null;
}

/** Parse the origin of `sender.url` (fall back to `sender.origin`). */
export function senderOrigin(sender: chrome.runtime.MessageSender): string | null {
  const raw = sender.url ?? sender.origin;
  if (!raw) return null;
  try {
    return new URL(raw).origin;
  } catch {
    return null;
  }
}

/** True only when the message came from the Web Portal origin. */
export function isTrustedPortalSender(sender: chrome.runtime.MessageSender): boolean {
  return senderOrigin(sender) === PORTAL_ORIGIN;
}

/** Narrow an unknown external message to the handoff payload shape. */
export function isTokenHandoffMessage(message: unknown): message is TokenHandoffPayload {
  return (
    typeof message === "object" &&
    message !== null &&
    (message as { type?: unknown }).type === "READHEAD_TOKEN_HANDOFF"
  );
}

/**
 * Broadcast `AUTH_HANDOFF_COMPLETED` to the other extension contexts.
 * `Promise.resolve` wrapping keeps this safe against both the promise-based
 * Chrome API and callback-style test harnesses; delivery failure (no
 * surface open) is never an error — the state is persisted.
 */
export function broadcastHandoffComplete(userId: string): void {
  try {
    void Promise.resolve(
      chrome.runtime.sendMessage({ type: "AUTH_HANDOFF_COMPLETED", user_id: userId }),
    ).catch(() => undefined);
  } catch {
    // no surfaces to notify — the wizard resumes from persisted state
  }
}

/**
 * Pure handler — exported for unit tests (wrong origin / wrong type are
 * decided BEFORE any state mutation). Returns `null` when the message must
 * be ignored silently (no sendResponse at all).
 */
export async function handleExternalHandoff(
  message: unknown,
  sender: chrome.runtime.MessageSender,
): Promise<ExternalHandoffResponse | null> {
  if (!isTrustedPortalSender(sender) || !isTokenHandoffMessage(message)) {
    return null;
  }
  try {
    const user = await applyHandoff(message);
    // L8: another account → purge the previous one, then switch identity
    // here so the extension follows even with no panel open.
    await adoptHandoffIdentity(user.id);
    // Broadcast to every extension surface (Side Panel wizard listens);
    // runtime messages never loop back into this worker's own listeners.
    broadcastHandoffComplete(user.id);
    return { ok: true, user_id: user.id };
  } catch (error) {
    return {
      ok: false,
      error:
        error instanceof ApiError
          ? `VERIFY_FAILED_${error.status}`
          : "HANDOFF_FAILED",
    };
  }
}

/** Register the `onMessageExternal` listener (called once at worker boot). */
export function registerExternalHandoff(): void {
  chrome.runtime.onMessageExternal.addListener((message, sender, sendResponse) => {
    if (
      isTrustedPortalSender(sender) &&
      (isPortalLogoutMessage(message) || isPortalSettingsChangedMessage(message))
    ) {
      void handlePortalControl(message, sender).then((response) => {
        if (response) sendResponse(response);
      });
      return true;
    }
    // Wrong origin / wrong type → silent ignore: close the channel
    // immediately (no response) so the portal's promise settles at once.
    if (!isTrustedPortalSender(sender) || !isTokenHandoffMessage(message)) {
      return false;
    }
    void handleExternalHandoff(message, sender).then((response) => {
      if (response) sendResponse(response);
    });
    // Keep the channel open for the async verify round-trip.
    return true;
  });
}
