/**
 * Chat turn recorder for non-panel surfaces (FE-33).
 *
 * The FE-33 in-page toast streams a quick-action turn on the content-script
 * side, where the panel's zustand `useChatStore` instance does NOT live.
 * The conversation record `readhead.chat.<sessionId>` is the integration
 * point: this recorder appends/patches turns through READ-MODIFY-WRITE on
 * the persisted record so a write from the toast and a write from an open
 * panel converge instead of clobbering each other (the panel adopts
 * external writes for its active session via `storage.onChanged` —
 * `useChatStore.hydrateOne`).
 *
 * Privacy Mode (contract §2.4): ephemeral turns NEVER touch disk — the
 * caller simply does not invoke the recorder in that case.
 *
 * Turn shape mirrors `ChatTurn` (useChatStore) exactly so the panel renders
 * recorded turns without any special-casing.
 */
import type { Citation, StreamDoneMeta, StreamErrorData } from "@/shared/types/ai";
import type { QuizTurnRef } from "@/shared/types/quiz";
import { errorPolicyFor } from "@/shared/services/aiStreamPolicy";
import { getStorageAdapter } from "@/shared/services/storageAdapter";
import { CHAT_KEY_PREFIX, MAX_PERSISTED_TURNS, type ChatConversation, type ChatTurn } from "@/shared/stores/useChatStore";
import { randomUUID } from "@/shared/utils/uuid";

/** Validity guard: a corrupt/foreign record is treated as empty. */
function isConversation(value: unknown): value is ChatConversation {
  if (!value || typeof value !== "object") return false;
  const candidate = value as ChatConversation;
  return Array.isArray(candidate.turns);
}

async function readConversation(sessionId: string): Promise<ChatConversation> {
  try {
    const record = await getStorageAdapter().get<ChatConversation>(
      `${CHAT_KEY_PREFIX}${sessionId}`,
    );
    return isConversation(record) ? record : { conversationId: null, turns: [] };
  } catch {
    return { conversationId: null, turns: [] };
  }
}

async function writeConversation(sessionId: string, conversation: ChatConversation): Promise<void> {
  const persistable: ChatConversation = {
    conversationId: conversation.conversationId,
    // Cap the tail exactly like the panel store (oldest dropped first).
    turns: conversation.turns.slice(-MAX_PERSISTED_TURNS),
  };
  try {
    await getStorageAdapter().set(`${CHAT_KEY_PREFIX}${sessionId}`, persistable);
  } catch {
    // Persistence failure never breaks the toast ("not saved" is a panel
    // concept; the in-page result still rendered).
  }
}

function newTurnId(): string {
  return randomUUID();
}

export interface QuickActionTurnIds {
  userTurnId: string;
  assistantTurnId: string;
}

/**
 * Append the user turn + the streaming assistant row BEFORE the stream
 * opens (chronological feed; a crash mid-stream still leaves the request
 * visible in the conversation, matching the panel's turn discipline).
 */
export async function recordTurnStart(
  sessionId: string,
  userText: string,
): Promise<QuickActionTurnIds> {
  const conversation = await readConversation(sessionId);
  const now = new Date().toISOString();
  const userTurn: ChatTurn = {
    id: newTurnId(),
    role: "user",
    text: userText,
    createdAt: now,
    streaming: false,
    citations: [],
    origin: "quick-action", // L9: a task label, not a replayable chat prompt
  };
  const assistantTurn: ChatTurn = {
    id: newTurnId(),
    role: "assistant",
    text: "",
    createdAt: now,
    streaming: true,
    citations: [],
  };
  conversation.turns = [...conversation.turns, userTurn, assistantTurn];
  await writeConversation(sessionId, conversation);
  return { userTurnId: userTurn.id, assistantTurnId: assistantTurn.id };
}

/** Adopt the `start` event's conversation id so later turns continue it. */
export async function recordConversationId(sessionId: string, conversationId: string): Promise<void> {
  const conversation = await readConversation(sessionId);
  if (conversation.conversationId === conversationId) return;
  conversation.conversationId = conversationId;
  await writeConversation(sessionId, conversation);
}

/**
 * FE-36: append a CLIENT-SIDE quiz card turn to the persisted session chat
 * (BE has no append-message API — the card references `quiz_id` and the
 * panel adopts it via `hydrateOne`; the QuizInlineCard fetches live data
 * from `GET /quiz/{quiz_id}`). Idempotent per quiz id.
 */
export async function recordQuizTurn(
  sessionId: string,
  quiz: QuizTurnRef,
): Promise<void> {
  const conversation = await readConversation(sessionId);
  const turnId = `quiz-${quiz.quizId}`;
  if (conversation.turns.some((turn) => turn.id === turnId)) return;
  conversation.turns = [
    ...conversation.turns,
    {
      id: turnId,
      role: "assistant",
      text: "",
      createdAt: new Date().toISOString(),
      streaming: false,
      citations: [],
      quiz,
    },
  ];
  await writeConversation(sessionId, conversation);
}

export interface TurnEndPatch {
  text?: string;
  /** Terminal success (`done` event). */
  doneMeta?: StreamDoneMeta;
  /** Terminal failure (`error` event or thrown ApiError/StreamInterruptedError). */
  error?: StreamErrorData | null;
  /** Silent disconnect (EOF/idle watchdog) — partial text settles. */
  interrupted?: boolean;
  /** User Stop / abort — partial text settles, no badge. */
  settled?: boolean;
  citations?: Citation[];
}

/** Merge the terminal state of the assistant turn into the record. */
export async function recordTurnEnd(
  sessionId: string,
  assistantTurnId: string,
  patch: TurnEndPatch,
): Promise<void> {
  const conversation = await readConversation(sessionId);
  conversation.turns = conversation.turns.map((turn) => {
    if (turn.id !== assistantTurnId) return turn;
    const next: ChatTurn = { ...turn };
    if (patch.text !== undefined) next.text = patch.text;
    if (patch.citations) {
      // BE may re-emit a citation already attached — keep pills unique.
      next.citations = patch.citations.filter(
        (citation, index) =>
          patch.citations!.findIndex((c) => c.source_id === citation.source_id) === index,
      );
    }
    if (patch.doneMeta) {
      const meta = patch.doneMeta;
      next.streaming = false;
      next.messageId = meta.message_id;
      next.finishReason = meta.finish_reason;
      next.incomplete = meta.finish_reason === "length";
      next.uncertaintyFlag = meta.uncertainty_flag === true;
      next.uncertain = next.uncertain || /\[UNCERTAIN\]/.test(next.text);
      next.provider = meta.provider;
      next.model = meta.model;
      next.tokens = {
        total: meta.total_tokens,
        input: meta.input_tokens,
        output: meta.output_tokens,
      };
    }
    if (patch.error) {
      next.streaming = false;
      next.error = { code: patch.error.code, detail: patch.error.detail };
    }
    if (patch.interrupted) {
      next.streaming = false;
      next.interrupted = true;
    }
    if (patch.settled) {
      next.streaming = false;
    }
    return next;
  });
  if (patch.error && errorPolicyFor(patch.error.code) === "tab-mismatch") {
    // Mirrors the panel's `detachConversation`: the stored thread belongs to
    // ANOTHER page, so the next quick action must start a fresh one here
    // instead of failing again forever. Done in this same read-modify-write
    // so the turn's own settle can never resurrect the detached id.
    conversation.conversationId = null;
  }
  await writeConversation(sessionId, conversation);
}

/** Read the persisted conversation id (quick actions continue the thread). */
export async function loadConversationId(sessionId: string): Promise<string | null> {
  return (await readConversation(sessionId)).conversationId;
}
