/**
 * Chat store (FE-12) — per-reading-session conversation turns (ADR-12).
 *
 * Keyed by `reading_session_id`: switching tabs swaps the whole conversation
 * object (never merges), and the Side Panel re-keys on the same id. Turns
 * persist to `chrome.storage.local` (`readhead.chat.<sessionId>`) so closing
 * the panel never loses history — EXCEPT Privacy-Mode turns (ephemeral:
 * in-memory only, never persisted, never synced — contract §2.4; the client
 * owns `ephemeral_history` in Privacy Mode, max 10 messages / 16 KB, oldest
 * trimmed first, see `buildEphemeralHistory`).
 *
 * The stream controller (streamRunner, ADR-15) is the only writer during
 * streaming; components read via selectors and re-render memoized.
 */
import { create } from "zustand";
import type { Citation, StreamDoneMeta, StreamErrorData } from "@/shared/types/ai";
import type { UUID } from "@/shared/types/api";
import type { QuizTurnRef } from "@/shared/types/quiz";
import { getStorageAdapter, STORAGE_KEYS } from "@/shared/services/storageAdapter";
import { randomUUID } from "@/shared/utils/uuid";

export const MAX_PERSISTED_TURNS = 100;
/** Contract §2.4: ephemeral_history ≤ 10 messages, ≤ 16 KB UTF-8 serialized. */
export const EPHEMERAL_MAX_MESSAGES = 10;
export const EPHEMERAL_MAX_BYTES = 16_384;

export interface ChatTurn {
  id: string;
  role: "user" | "assistant";
  text: string;
  createdAt: string;
  /** True while tokens are still arriving. */
  streaming: boolean;
  /** Privacy-Mode turn — never persisted, per-turn badge in the UI. */
  ephemeral?: boolean;
  provider?: string | null;
  model?: string | null;
  /**
   * BE assistant message id from the `done` event (FE-14 feedback target).
   * Absent on error/interrupted/not-saved turns — feedback is impossible
   * without it (contract: `404 MESSAGE_NOT_FOUND`).
   */
  messageId?: UUID | null;
  citations: Citation[];
  /**
   * SSE `event: error` (handshake ApiError codes land here too). `retryAt`
   * (epoch ms) is set for 429s that carried `Retry-After`: the turn shows a
   * countdown and keeps Retry disabled until then.
   */
  error?: { code: string; detail: string; retryAt?: number | null } | null;
  /** Silent disconnect (EOF without terminal / 30s idle watchdog). */
  interrupted?: boolean;
  /** `PERSISTENCE_FAILED` — text stays copyable ("Not saved" label). */
  notSaved?: boolean;
  /** `finish_reason: "length"` — amber incomplete notice. */
  incomplete?: boolean;
  /** Inline `[UNCERTAIN]` marker present in the text (BR-13). */
  uncertain?: boolean;
  /** `done.uncertainty_flag` (distinct from the inline marker). */
  uncertaintyFlag?: boolean;
  /** Nullable per contract — chips render only for non-null values. */
  tokens?: { total: number | null; input: number | null; output: number | null } | null;
  finishReason?: "stop" | "length" | null;
  /**
   * FE-36: client-side quiz card (Spec v2 §4.4). BE has NO append-message
   * API — a generated quiz is attached to the conversation flow CLIENT-SIDE
   * referencing `quiz_id`; the authoritative data lives at
   * `GET /quiz/{quiz_id}` (quiz history). Never sent to BE.
   */
  quiz?: QuizTurnRef;
  /**
   * L9: the turn was recorded by an in-page quick action (Explain/Summarize/
   * Translate…). Its "question" is a display label, not a chat prompt, so
   * the panel offers no Retry for it.
   */
  origin?: "quick-action";
}

export interface ChatConversation {
  /** From the stream `start` event; sent on subsequent turns. */
  conversationId: UUID | null;
  turns: ChatTurn[];
}

export interface ChatState {
  conversations: Record<string, ChatConversation>;
  /** Session ids with an in-flight stream (ADR-15 background badge). */
  runningStreams: Record<string, true>;
  /** 409 CONVERSATION_BUSY modal payload (null = closed). */
  busyModal: { sessionId: string; detail: string } | null;

  getConversation: (sessionId: string) => ChatConversation;
  addUserTurn: (sessionId: string, text: string, ephemeral: boolean) => ChatTurn;
  addAssistantTurn: (sessionId: string, ephemeral: boolean) => ChatTurn;
  appendTokens: (sessionId: string, turnId: string, chunk: string) => void;
  addCitation: (sessionId: string, turnId: string, citation: Citation) => void;
  finishTurn: (sessionId: string, turnId: string, meta: StreamDoneMeta) => void;
  failTurn: (sessionId: string, turnId: string, error: StreamErrorData) => void;
  markInterrupted: (sessionId: string, turnId: string) => void;
  /** Silent-stop fallback for aborted turns — keeps the partial text. */
  settleTurn: (sessionId: string, turnId: string) => void;
  clearConversation: (sessionId: string) => void;
  /**
   * Tab-mismatch UX (owner report 14/12): the active conversation belongs to
   * a DIFFERENT page — detach it (conversationId → null) so the next send
   * starts a fresh conversation HERE, while keeping the visible turns so the
   * reader still sees their prompt + the friendly explanation banner.
   */
  detachConversation: (sessionId: string) => void;
  markStreamRunning: (sessionId: string, running: boolean) => void;
  setBusyModal: (busy: ChatState["busyModal"]) => void;
  /** Rehydrate persisted conversations (panel boot). */
  hydrate: () => Promise<void>;
  /** FE-33: adopt an external write for ONE session (toast quick actions). */
  hydrateOne: (sessionId: string) => Promise<void>;
  /**
   * FE-35 auto-rebind: adopt the rebound conversation and prepend the
   * backfilled BE messages (chronological) before any local turns.
   */
  applyRebind: (sessionId: string, conversationId: UUID, turns: ChatTurn[]) => void;
  /**
   * FE-36: attach a client-side quiz card turn to the session chat (the
   * card itself fetches live data from `GET /quiz/{quiz_id}`).
   */
  addQuizTurn: (sessionId: string, quiz: QuizTurnRef) => ChatTurn;
  /** FE-17 session purge: clear every conversation + persisted chat key. */
  purgeAll: () => void;
}

const INITIAL_CONVERSATION: ChatConversation = { conversationId: null, turns: [] };

export const CHAT_KEY_PREFIX = STORAGE_KEYS.chatPrefix;

/**
 * F03-C5 crash recovery (validated real-stack 2026-12-15): a turn persisted
 * with `streaming: true` means the writing context DIED mid-stream — an
 * extension update/reload kills the panel before finishTurn/markInterrupted
 * can run, so the flag survives in chrome.storage. On adoption (hydrate /
 * hydrateOne) settle it as INTERRUPTED: partial text stays (contract §8)
 * and the manual "Thử lại" affordance renders (ChatMessageItem notice).
 */
function settleOrphanStreams(turns: ChatTurn[]): ChatTurn[] {
  let orphan = false;
  const settled = turns.map((turn) => {
    if (!turn.streaming) return turn;
    orphan = true;
    return { ...turn, streaming: false, interrupted: true };
  });
  return orphan ? settled : turns;
}

/** Session ids may contain characters fine for keys; prefix is fixed. */
function chatKey(sessionId: string): string {
  return `${CHAT_KEY_PREFIX}${sessionId}`;
}

function newTurnId(): string {
  return randomUUID();
}

export const useChatStore = create<ChatState>()((set, get) => {
  const persist = (sessionId: string): void => {
    const conversation = get().conversations[sessionId];
    if (!conversation) return;
    // Ephemeral (Privacy-Mode) turns never touch disk; cap the tail.
    const persistable = conversation.turns
      .filter((turn) => !turn.ephemeral)
      .slice(-MAX_PERSISTED_TURNS);
    void getStorageAdapter()
      .set(chatKey(sessionId), { conversationId: conversation.conversationId, turns: persistable })
      .catch(() => undefined);
  };

  const mutateConversation = (
    sessionId: string,
    mutator: (conversation: ChatConversation) => ChatConversation,
  ): void => {
    set((state) => {
      const conversation = state.conversations[sessionId] ?? INITIAL_CONVERSATION;
      return {
        conversations: {
          ...state.conversations,
          [sessionId]: mutator(conversation),
        },
      };
    });
    persist(sessionId);
  };

  const mutateTurn = (
    sessionId: string,
    turnId: string,
    mutator: (turn: ChatTurn) => ChatTurn,
  ): void => {
    mutateConversation(sessionId, (conversation) => ({
      ...conversation,
      turns: conversation.turns.map((turn) => (turn.id === turnId ? mutator(turn) : turn)),
    }));
  };

  return {
    conversations: {},
    runningStreams: {},
    busyModal: null,

    getConversation: (sessionId) => get().conversations[sessionId] ?? INITIAL_CONVERSATION,

    addUserTurn: (sessionId, text, ephemeral) => {
      const turn: ChatTurn = {
        id: newTurnId(),
        role: "user",
        text,
        createdAt: new Date().toISOString(),
        streaming: false,
        ephemeral,
        citations: [],
      };
      mutateConversation(sessionId, (conversation) => ({
        ...conversation,
        turns: [...conversation.turns, turn],
      }));
      return turn;
    },

    addAssistantTurn: (sessionId, ephemeral) => {
      const turn: ChatTurn = {
        id: newTurnId(),
        role: "assistant",
        text: "",
        createdAt: new Date().toISOString(),
        streaming: true,
        ephemeral,
        citations: [],
      };
      mutateConversation(sessionId, (conversation) => ({
        ...conversation,
        turns: [...conversation.turns, turn],
      }));
      return turn;
    },

    appendTokens: (sessionId, turnId, chunk) => {
      mutateTurn(sessionId, turnId, (turn) => ({ ...turn, text: turn.text + chunk }));
    },

    addCitation: (sessionId, turnId, citation) => {
      mutateTurn(sessionId, turnId, (turn) => {
        // BE may re-emit a citation already attached — keep pills unique.
        if (turn.citations.some((existing) => existing.source_id === citation.source_id)) {
          return turn;
        }
        return { ...turn, citations: [...turn.citations, citation] };
      });
    },

    finishTurn: (sessionId, turnId, meta) => {
      mutateTurn(sessionId, turnId, (turn) => ({
        ...turn,
        streaming: false,
        // FE-14: the feedback widget links to THIS id (BE relational key).
        messageId: meta.message_id,
        finishReason: meta.finish_reason,
        incomplete: meta.finish_reason === "length",
        uncertaintyFlag: meta.uncertainty_flag === true,
        uncertain: turn.uncertain || /\[UNCERTAIN\]/.test(turn.text),
        provider: meta.provider,
        model: meta.model,
        tokens: {
          total: meta.total_tokens,
          input: meta.input_tokens,
          output: meta.output_tokens,
        },
      }));
    },

    failTurn: (sessionId, turnId, error) => {
      mutateTurn(sessionId, turnId, (turn) => ({
        ...turn,
        streaming: false,
        // Already-streamed text is NEVER discarded on errors (contract §8).
        error: {
          code: error.code,
          detail: error.detail,
          retryAt:
            typeof error.retry_after === "number" && error.retry_after > 0
              ? Date.now() + error.retry_after * 1000
              : null,
        },
        notSaved: error.code === "PERSISTENCE_FAILED" ? true : turn.notSaved,
      }));
    },

    markInterrupted: (sessionId, turnId) => {
      mutateTurn(sessionId, turnId, (turn) => ({
        ...turn,
        streaming: false,
        interrupted: true,
      }));
    },

    settleTurn: (sessionId, turnId) => {
      mutateTurn(sessionId, turnId, (turn) => ({ ...turn, streaming: false }));
    },

    clearConversation: (sessionId) => {
      mutateConversation(sessionId, () => ({ ...INITIAL_CONVERSATION }));
      void getStorageAdapter().remove(chatKey(sessionId)).catch(() => undefined);
    },

    detachConversation: (sessionId) => {
      mutateConversation(sessionId, (conversation) => ({
        ...conversation,
        conversationId: null,
      }));
    },

    /**
     * FE-17 session purge: wipe EVERY conversation (state + persisted keys)
     * instantly — multi-account handover must not leak user A's history to
     * user B (FR-ACC-04). Stream state is reset too (streams are aborted
     * separately by the purge orchestrator).
     */
    purgeAll: () => {
      const sessions = Object.keys(get().conversations);
      set({ conversations: {}, runningStreams: {}, busyModal: null });
      for (const sessionId of sessions) {
        void getStorageAdapter().remove(chatKey(sessionId)).catch(() => undefined);
      }
    },

    markStreamRunning: (sessionId, running) => {
      set((state) => {
        const next = { ...state.runningStreams };
        if (running) next[sessionId] = true;
        else delete next[sessionId];
        return { runningStreams: next };
      });
    },

    setBusyModal: (busy) => set({ busyModal: busy }),

    hydrate: async () => {
      try {
        const keys = await getStorageAdapter().keys();
        const chatKeys = keys.filter((key) => key.startsWith(CHAT_KEY_PREFIX));
        const loaded: Record<string, ChatConversation> = {};
        for (const key of chatKeys) {
          const record = await getStorageAdapter().get<{
            conversationId: UUID | null;
            turns: ChatTurn[];
          }>(key);
          if (!record) continue;
          loaded[key.slice(CHAT_KEY_PREFIX.length)] = {
            conversationId: record.conversationId ?? null,
            turns: Array.isArray(record.turns) ? settleOrphanStreams(record.turns) : [],
          };
        }
        if (Object.keys(loaded).length > 0) {
          set((state) => ({ conversations: { ...loaded, ...state.conversations } }));
        }
      } catch {
        // Storage hiccup → start with empty conversations; never block boot.
      }
    },

    /**
     * FE-33: adopt an EXTERNAL write for one session (the in-page toast
     * records quick-action turns through chatTurnRecorder read-modify-write
     * merges on the SAME persisted key). Wired in the panel via
     * `chrome.storage.onChanged`; skipped while THIS context streams the
     * session (its finish-write is the authority, re-read on next boot).
     */
    hydrateOne: async (sessionId) => {
      if (get().runningStreams[sessionId]) return;
      try {
        const record = await getStorageAdapter().get<{
          conversationId: UUID | null;
          turns: ChatTurn[];
        }>(`${CHAT_KEY_PREFIX}${sessionId}`);
        if (!record || !Array.isArray(record.turns)) return;
        set((state) => ({
          conversations: {
            ...state.conversations,
            [sessionId]: {
              conversationId: record.conversationId ?? null,
              turns: settleOrphanStreams(record.turns),
            },
          },
        }));
      } catch {
        // Storage hiccup → keep the in-memory view; never break the panel.
      }
    },

    applyRebind: (sessionId, conversationId, turns) => {
      // Local turns (if any — same session continuing) stay AFTER the
      // backfilled server history: the feed reads chronologically.
      set((state) => ({
        conversations: {
          ...state.conversations,
          [sessionId]: {
            conversationId,
            turns: [...turns, ...(state.conversations[sessionId]?.turns ?? [])],
          },
        },
      }));
    },

    addQuizTurn: (sessionId, quiz) => {
      const turn: ChatTurn = {
        id: `quiz-${quiz.quizId}`,
        role: "assistant",
        text: "",
        createdAt: new Date().toISOString(),
        streaming: false,
        citations: [],
        quiz,
      };
      mutateConversation(sessionId, (conversation) => ({
        ...conversation,
        // One card per quiz id — re-triggers never duplicate the card.
        turns: conversation.turns.some((existing) => existing.id === turn.id)
          ? conversation.turns
          : [...conversation.turns, turn],
      }));
      return turn;
    },
  };
});

/**
 * Privacy-Mode multi-turn context (contract §2.4): the CLIENT owns
 * `ephemeral_history`. Max 10 messages, ≤ 16 KB UTF-8 serialized; the
 * oldest turns trim first. Never persisted, never synced.
 */
export function buildEphemeralHistory(turns: ChatTurn[]): Array<{ role: "user" | "assistant"; content: string }> {
  const candidates = turns
    .filter((turn) => !turn.error && turn.text.trim().length > 0)
    .map((turn) => ({ role: turn.role, content: turn.text }));

  const trimmed = candidates.slice(-EPHEMERAL_MAX_MESSAGES);
  while (
    trimmed.length > 0 &&
    new TextEncoder().encode(JSON.stringify(trimmed)).length > EPHEMERAL_MAX_BYTES
  ) {
    trimmed.shift();
  }
  return trimmed;
}
