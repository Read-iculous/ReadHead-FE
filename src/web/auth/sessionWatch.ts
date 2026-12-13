/**
 * App-wide session lifecycle watchers (validation 10: F02-C6 + F03-C4),
 * installed ONCE from main.tsx — same pattern as the `onSessionEnded` hook.
 *
 * - `visibilitychange → visible`: an idle/background tab re-syncs its session
 *   the moment the user actually looks at it. A suspended or revoked account
 *   cleans itself up WITHOUT any click and with zero background polling
 *   (nothing runs while nobody is watching — owner decision 12/2026).
 * - `online` while `bootFailed`: the boot-failure screen retries the boot
 *   automatically, once per reconnect — still no sign-out on failure (the
 *   refresh token is kept; the manual "Thử lại" button stays as-is).
 */
import { useWebAuthStore } from "./useWebAuthStore";

export function installSessionWatch(): void {
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState !== "visible") return;
    const { status, refreshUser, boot } = useWebAuthStore.getState();
    if (status === "authed") void refreshUser();
    else if (status === "bootFailed" && navigator.onLine) void boot();
  });
  window.addEventListener("online", () => {
    const { status, boot } = useWebAuthStore.getState();
    if (status === "bootFailed") void boot();
  });
}
