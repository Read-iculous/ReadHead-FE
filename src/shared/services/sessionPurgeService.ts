/**
 * Session purge service (FE-17) — the master logout handler.
 *
 * Guarantees (FR-ACC-04, multi-account handover):
 *  - ALL per-user local state is wiped in one shot: drafts (incl. pending
 *    debounced writes), chat conversations, tab context + cached article
 *    extracts, quiz session caches, the proactive dwell state and the
 *    settings cache. Device-scoped prefs (accessibility typography, master
 *    switch) survive — they are not user identity data.
 *  - Every in-flight API call is ABORTED (apiClient master purge signal +
 *    streamRunner stop-all) so a doomed request never writes into cleared
 *    stores.
 *  - `ACTION_PURGE_SESSION` is broadcast through the message bus so every
 *    OTHER surface (popup, other panels, content scripts) purges too.
 *
 * Anti-Auto-Retry preserved (FR-ERR-04): the purge never queues or replays
 * anything — the outbox (FE-18) is explicitly flushed-and-cleared scope.
 *
 * Import discipline (Architecture lens): this module must NOT import
 * useAuthStore — the auth store calls INTO this service on logout, keeping
 * the dependency edge one-directional.
 */
import { getStorageAdapter, getSessionStorageAdapter, STORAGE_KEYS } from "./storageAdapter";
import { purgeAllDrafts, cancelPendingDraftSaves } from "./draftRecoveryService";
import { purgeInflightRequests } from "./apiClient";
import { clear as clearOutbox } from "./outboxQueue";
import { sendMessage } from "@/extension/background/messageBus";
import { CHAT_KEY_PREFIX, useChatStore } from "@/shared/stores/useChatStore";
import { useTabContextStore } from "@/shared/stores/useTabContextStore";
import { useSettingsStore } from "@/shared/stores/useSettingsStore";

export type PurgeReason = "logout" | "unauthorized" | "password-reset";

const QUIZ_CACHE_PREFIX = "quiz_";
const DWELL_SESSION_KEY = "readhead_proactive_state";

/** Wipe every per-user storage key (drafts handled by the draft service). */
async function purgeStorage(): Promise<void> {
  const local = getStorageAdapter();
  const session = getSessionStorageAdapter();
  try {
    const keys = await local.keys();
    await Promise.all(
      keys
        .filter(
          (key) =>
            key.startsWith(STORAGE_KEYS.articlePrefix) ||
            key.startsWith(STORAGE_KEYS.settings) ||
            key === STORAGE_KEYS.tabContext ||
            // FE-18: the cursor + synced cache are USER-SCOPED — a cursor
            // minted for user A is tenant-bound and would 400 under user B.
            key === STORAGE_KEYS.syncCursor ||
            key === STORAGE_KEYS.syncCache ||
            // FE-35: the URL→conversation index is USER-SCOPED — an account
            // switch must never resume user A's conversations for user B.
            key.startsWith("readhead.convindex.") ||
            // L8: the extension's session secret and per-user choices must
            // not outlive the account — user B never inherits user A's
            // refresh token, model pick or per-tab reading sessions.
            key === STORAGE_KEYS.extensionRefresh ||
            key === STORAGE_KEYS.activeModel ||
            key === STORAGE_KEYS.serverDefaultModel ||
            key.startsWith(STORAGE_KEYS.tabSessionPrefix) ||
            key.startsWith(CHAT_KEY_PREFIX),
        )
        .map((key) => local.remove(key)),
    );
  } catch {
    // Storage best-effort — identity removal (auth store) is the authority.
  }
  try {
    const sessionKeys = await session.keys();
    await Promise.all(
      sessionKeys
        .filter((key) => key.startsWith(QUIZ_CACHE_PREFIX) || key === DWELL_SESSION_KEY)
        .map((key) => session.remove(key)),
    );
  } catch {
    // Session storage may not exist in some contexts — ignore.
  }
}

/**
 * Run the full local purge. `reason` is informational (telemetry-safe).
 * Returns the number of drafts removed (diagnostics).
 */
export async function purgeLocalSessionData(
  reason: PurgeReason = "logout",
  options: { memoryOnly?: boolean } = {},
): Promise<number> {
  // 1. Abort everything in flight FIRST — no writes into cleared stores.
  stopAllStreamsSafe();
  purgeInflightRequests();
  cancelPendingDraftSaves();

  if (options.memoryOnly) {
    // L8: another context already wiped storage (worker-driven sign-out or
    // account switch) — drop this context's in-memory copies only.
    useChatStore.setState({ conversations: {}, runningStreams: {}, busyModal: null });
    useTabContextStore.setState({
      tabId: null,
      readingSessionId: null,
      pageUrl: null,
      pageTitle: null,
      article: null,
      selection: null,
      draft: "",
      composerFocus: null,
    });
    useSettingsStore.setState({ settings: null, error: null });
    console.info("[ReadHead] session purged (memory)", { reason });
    return 0;
  }

  // 2. Wipe stores (zustand + persisted keys).
  useChatStore.getState().purgeAll();
  await useTabContextStore.getState().clear();
  await useSettingsStore.getState().clear().catch(() => undefined);
  const draftsRemoved = await purgeAllDrafts();
  await purgeStorage();
  // FE-18: queued offline mutations are user A's data — a handover must
  // never push them under user B's identity (FR-ACC-04).
  await clearOutbox();

  console.info("[ReadHead] session purged", { reason, draftsRemoved });
  return draftsRemoved;
}

/** streamRunner lives in the sidepanel layer — dynamic import avoids a
 *  hard dependency from shared services into extension code. */
function stopAllStreamsSafe(): void {
  void import("@/extension/sidepanel/streamRunner")
    .then(({ stopAllStreams }) => stopAllStreams())
    .catch(() => undefined); // web/preview context — nothing to abort
}

/**
 * Purge locally AND tell every other surface to do the same (best-effort —
 * the broadcast must never block or fail the logout itself).
 */
export async function purgeSessionEverywhere(reason: PurgeReason = "logout"): Promise<void> {
  await purgeLocalSessionData(reason);
  await sendMessage({ type: "ACTION_PURGE_SESSION", reason }).catch(() => undefined);
}
