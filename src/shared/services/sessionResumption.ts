/**
 * Session-per-URL resumption (FE-35, Spec v2 §4.1) — the auto-rebind
 * orchestrator.
 *
 * When a chat surface activates a tab whose reading session has NO
 * conversation yet, this service consults the local URL index
 * (`conversationUrlIndex.ts`) and rebinds the fresh session to the old
 * conversation via `conversationBindService.ts`:
 *
 *   guard (privacy / streaming / already-bound / anonymous)
 *     → index lookup by the EXACT page URL
 *     → `POST /ai/conversations/{id}/bind` (fresh reading_session_id + URL)
 *     → bound: backfill the most recent messages into the feed
 *     → every failure path is explicit and NEVER forced:
 *        mismatch → skip silently (fresh session; the old conversation
 *                   stays accessible on the Web Portal)
 *        busy     → the caller's wait modal (conversation streams elsewhere)
 *        degraded → skip silently; the index entry stays for a later retry
 *        not-found→ drop the stale index entry
 *        unreachable (offline etc.) → skip; entry kept
 *
 * The orchestrator is dependency-injected so every branch is unit-testable
 * without React or chrome.
 */
import type { ChatTurn } from "@/shared/stores/useChatStore";
import type { UUID } from "@/shared/types/api";
import type { BindOutcome } from "@/shared/services/conversationBindService";

export interface ResumptionDeps {
  lookup: (userId: string, pageUrl: string) => Promise<UUID | null>;
  bind: (input: {
    conversationId: UUID;
    readingSessionId: string;
    pageUrl: string;
  }) => Promise<BindOutcome>;
  loadMessages: (conversationId: UUID) => Promise<ChatTurn[] | null>;
  forget: (userId: string, conversationId: string) => Promise<void>;
  /** Adopt the conversation + prepend the backfilled turns into the feed. */
  apply: (sessionId: string, conversationId: UUID, turns: ChatTurn[]) => void;
  /** 409 CONVERSATION_BUSY — the caller's wait modal for this session. */
  showBusy: (sessionId: string, detail: string) => void;
}

export type ResumptionOutcome =
  | "skipped-privacy" // Privacy Mode: no index, no BE writes (contract §2.4)
  | "skipped-streaming" // the session is mid-stream — never touch its state
  | "skipped-bound" // the session already has a conversation
  | "skipped-anon" // no identity — nothing to look up
  | "no-history" // index miss: genuinely fresh URL
  | "resumed" // bound + backfilled
  | "bound-no-messages" // bound but the message fetch failed — turns continue
  | "mismatch" // 400 — skipped, fresh session, never forced
  | "busy" // 409 — modal shown
  | "degraded" // 503 — skipped silently, index kept for retry
  | "stale" // 404 — index entry dropped
  | "unreachable"; // offline / other — skipped, index kept

export interface ResumptionInput {
  userId: string;
  sessionId: string;
  pageUrl: string;
  readingSessionId: string;
  hasConversation: boolean;
  hasRunningStream: boolean;
  privacyMode: boolean;
  deps: ResumptionDeps;
}

const BUSY_DETAIL =
  "Hội thoại này đang được stream ở tab khác. Đợi phản hồi hoàn tất rồi thử lại.";

export async function autoRebindSession(input: ResumptionInput): Promise<ResumptionOutcome> {
  const { deps } = input;
  if (input.privacyMode) return "skipped-privacy";
  if (input.hasRunningStream) return "skipped-streaming";
  if (input.hasConversation) return "skipped-bound";
  if (!input.userId) return "skipped-anon";
  if (!input.pageUrl) return "no-history";

  const conversationId = await deps.lookup(input.userId, input.pageUrl);
  if (!conversationId) return "no-history";

  const outcome = await deps.bind({
    conversationId,
    readingSessionId: input.readingSessionId,
    pageUrl: input.pageUrl, // passed through UNCHANGED — never forced
  });

  switch (outcome.kind) {
    case "bound": {
      const messages = await deps.loadMessages(outcome.conversationId);
      deps.apply(input.sessionId, outcome.conversationId, messages ?? []);
      return messages ? "resumed" : "bound-no-messages";
    }
    case "mismatch":
      return "mismatch";
    case "busy":
      deps.showBusy(input.sessionId, BUSY_DETAIL);
      return "busy";
    case "degraded":
      return "degraded";
    case "not-found":
      await deps.forget(input.userId, conversationId);
      return "stale";
    case "unreachable":
    default:
      return "unreachable";
  }
}
