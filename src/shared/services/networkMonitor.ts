/**
 * Network monitor (FE-17) — offline resilience primitive.
 *
 * STRICT ANTI-AUTO-RETRY (FR-ERR-04, known-issues §8): when connectivity is
 * restored the system shows the green "Internet connection restored" toast
 * (via `useNetworkStore.lastReconnectAt`) and does NOTHING else — pending
 * prompts are NEVER automatically re-dispatched (no duplicate billing, no
 * unintended LLM queries). The user must explicitly click Send. Feedback /
 * sync paths follow the same discipline (ADR-07: nothing auto-replays).
 */
import { useNetworkStore } from "@/shared/stores/useNetworkStore";

/** Attach global listeners; returns a detach function (idempotent). */
export function initNetworkMonitor(): () => void {
  const goOnline = (): void => useNetworkStore.getState().setOnline(true);
  const goOffline = (): void => useNetworkStore.getState().setOnline(false);

  window.addEventListener("online", goOnline);
  window.addEventListener("offline", goOffline);
  // Paint the current state (a panel opened while offline reports offline).
  useNetworkStore.getState().setOnline(navigator.onLine);

  return () => {
    window.removeEventListener("online", goOnline);
    window.removeEventListener("offline", goOffline);
  };
}
