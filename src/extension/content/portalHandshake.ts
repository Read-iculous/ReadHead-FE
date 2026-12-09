/**
 * FE-37 portal handshake (Spec v2 §2.6 "phát hiện extension").
 *
 * The Web Portal pings the host page (`window.postMessage`) to detect an
 * installed extension WITHOUT showing any handoff UI when it is absent. The
 * content script answers only on the portal origin, with the PUBLIC
 * extension id — never tokens (those flow exclusively through the
 * `externally_connectable` channel or the handoff.html fallback page).
 */
import { WEB_PORTAL_URL } from "@/shared/services/config";

const PORTAL_ORIGIN = WEB_PORTAL_URL.replace(/\/$/, "");
const PING_TYPE = "READHEAD_EXTENSION_PING";
const PONG_TYPE = "READHEAD_EXTENSION_PONG";

export function initPortalHandshake(): void {
  if (
    typeof window === "undefined" ||
    typeof chrome === "undefined" ||
    !chrome.runtime?.id
  ) {
    return;
  }
  window.addEventListener("message", (event: MessageEvent) => {
    if (event.origin !== PORTAL_ORIGIN) return;
    if (event.source !== window) return;
    const data = event.data as { type?: unknown } | null;
    if (!data || data.type !== PING_TYPE) return;
    event.source?.postMessage(
      { type: PONG_TYPE, extensionId: chrome.runtime.id },
      { targetOrigin: event.origin },
    );
  });
}
