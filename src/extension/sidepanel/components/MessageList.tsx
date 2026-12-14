/**
 * MessageList (FE-12) — the chat timeline. Wraps the streaming region in
 * `aria-live="polite"` (extension-surfaces §5) so screen readers announce
 * streamed content without interrupting input.
 *
 * Auto-scroll: the viewport sticks to the newest token while the reader is
 * at the bottom; a manual scroll-up pauses pinning until the reader returns
 * to the bottom (FE-12 AC — no scroll jumping while reading earlier text).
 */
import { memo, useCallback, useEffect, useRef } from "react";
import { useChatStore } from "@/shared/stores/useChatStore";
import type { ChatTurn } from "@/shared/stores/useChatStore";
import { ChatMessageItem } from "./ChatMessageItem";
import { QuizInlineCard } from "./QuizInlineCard";
import type { RunTurnParams } from "@/extension/sidepanel/streamRunner";

/** Pure stick decision — testable without layout. */
export function shouldStick(
  scrollTop: number,
  scrollHeight: number,
  clientHeight: number,
  threshold = 48,
): boolean {
  return scrollHeight - (scrollTop + clientHeight) <= threshold;
}

/** Stable empty identity — selectors must never mint new arrays per call. */
const EMPTY_TURNS: ChatTurn[] = [];

export function MessageList(props: {
  sessionId: string;
  tabId: number;
  retryParams: Omit<RunTurnParams, "prompt">;
}) {
  const { sessionId, tabId, retryParams } = props;
  const turns = useChatStore(
    (state) => state.conversations[sessionId]?.turns ?? EMPTY_TURNS,
  );
  const scrollRef = useRef<HTMLDivElement>(null);
  const stickRef = useRef(true);

  const onScroll = useCallback(() => {
    const node = scrollRef.current;
    if (!node) return;
    stickRef.current = shouldStick(node.scrollTop, node.scrollHeight, node.clientHeight);
  }, []);

  const lastTurn = turns[turns.length - 1];
  const lastLength = lastTurn?.text.length ?? 0;

  useEffect(() => {
    if (!stickRef.current) return;
    const node = scrollRef.current;
    if (node) node.scrollTop = node.scrollHeight;
  }, [turns.length, lastLength]);

  return (
    <div
      ref={scrollRef}
      onScroll={onScroll}
      data-rh-messages=""
      className="min-h-0 flex-1 overflow-y-auto px-3 py-3"
    >
      <div aria-live="polite" className="flex flex-col gap-3">
        {turns.map((turn) => (
          <TimelineItem key={turn.id} turn={turn} sessionId={sessionId} tabId={tabId} retryParams={retryParams} />
        ))}
      </div>
    </div>
  );
}

/**
 * Memoized per turn — an active stream re-renders only the streaming item;
 * historical messages never re-parse markdown (TechLead lens).
 */
const TimelineItem = memo(function TimelineItem(props: {
  turn: ChatTurn;
  sessionId: string;
  tabId: number;
  retryParams: Omit<RunTurnParams, "prompt">;
}) {
  // FE-36: a quiz turn renders the CLIENT-SIDE quiz card (BE has no
  // append-message API — the card references quiz_id and fetches live data
  // from GET /quiz/{id}); copy/retry/badges don't apply to it. The branch
  // lives here so ChatMessageItem's hooks keep a stable order.
  if (props.turn.quiz) {
    return (
      <article data-rh-message="" data-role="quiz" className="flex flex-col items-start gap-1">
        <QuizInlineCard quizId={props.turn.quiz.quizId} questionCount={props.turn.quiz.questionCount} />
      </article>
    );
  }
  return (
    <ChatMessageItem
      turn={props.turn}
      sessionId={props.sessionId}
      tabId={props.tabId}
      retryParams={props.retryParams}
    />
  );
});
