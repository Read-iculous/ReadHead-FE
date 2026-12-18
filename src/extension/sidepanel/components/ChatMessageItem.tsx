/**
 * ChatMessageItem (FE-12) — one conversation bubble: role, markdown body,
 * badges (ephemeral/Privacy-Mode, model, nullable token chip, amber
 * uncertainty notices), per-state notices (incomplete, interrupted + Retry,
 * "Not saved" + Copy), per-turn error banners, and citation pills.
 *
 * Every notice is DISTINCT (spec): `finish_reason:"length"` → incomplete
 * notice; `done.uncertainty_flag` → confidence chip; inline `[UNCERTAIN]`
 * in text → verify-against-source chip; silent disconnect → interrupted
 * badge + Retry; PERSISTENCE_FAILED → "Not saved" + Copy. Partial text is
 * NEVER discarded on any error path.
 */
import { memo, useCallback, useEffect, useState } from "react";
import { AlertTriangle, Check, Clock, Copy, Eye, PauseCircle, RefreshCw, ShieldOff } from "lucide-react";
import { ErrorBanner } from "@/shared/components/feedback/error-banner";
import { portalUrl } from "@/shared/services/config";
import { useChatStore, type ChatTurn } from "@/shared/stores/useChatStore";
import type { ErrorPolicyKind } from "@/extension/sidepanel/streamRunner";
import {
  errorPolicyFor,
  questionForAnswer,
  retryTurn,
  copyTurnText,
  type RunTurnParams,
} from "@/extension/sidepanel/streamRunner";
import { MarkdownViewer } from "./MarkdownViewer";
import { CitationPill } from "./CitationPill";
import { FeedbackWidget } from "./FeedbackWidget";
import { useTranslation } from "@/shared/i18n";

function openPortalSettings(): void {
  window.open(portalUrl("/settings"), "_blank", "noopener");
}

/** Whole seconds left until `retryAt` (epoch ms); 0 once it has passed. */
function secondsUntil(retryAt: number | null | undefined, now: number): number {
  return retryAt ? Math.max(0, Math.ceil((retryAt - now) / 1000)) : 0;
}

/**
 * 429 RATE_LIMIT_EXCEEDED — count down the server's Retry-After and keep
 * Retry disabled until it reaches zero, so a click never re-trips the limit.
 */
function RateLimitRow({ retryAt, retry }: { retryAt: number | null | undefined; retry: (() => void) | null }) {
  const { t } = useTranslation();
  const [now, setNow] = useState(() => Date.now());
  const remaining = secondsUntil(retryAt, now);
  useEffect(() => {
    if (remaining <= 0) return;
    const timer = window.setTimeout(() => setNow(Date.now()), 1000);
    return () => window.clearTimeout(timer);
  }, [remaining, now]);

  return (
    <ErrorBanner
      title={t("sidepanel.chat.rateLimit.title")}
      description={remaining > 0 ? t("sidepanel.chat.rateLimit.waitSeconds", { seconds: remaining }) : t("sidepanel.chat.rateLimit.canRetry")}
    >
      {retry && (
        <button
          type="button"
          data-rh-rate-limit-retry=""
          onClick={retry}
          disabled={remaining > 0}
          className="inline-flex items-center gap-1 rounded border border-border bg-card px-1.5 py-0.5 text-[11px] hover:bg-accent disabled:cursor-not-allowed disabled:opacity-50"
        >
          <RefreshCw size={11} aria-hidden />
          {remaining > 0 ? t("sidepanel.chat.retryIn", { seconds: remaining }) : t("sidepanel.chat.retry")}
        </button>
      )}
    </ErrorBanner>
  );
}

/** Error banner row per ERROR_POLICY — text kept, action varies. */
function TurnErrorRow({ turn, retry }: { turn: ChatTurn; retry: (() => void) | null }) {
  const { t } = useTranslation();
  const policy: ErrorPolicyKind | null = turn.error ? errorPolicyFor(turn.error.code) : null;
  if (!turn.error || !policy) return null;

  switch (policy) {
    case "rate-limit":
      return <RateLimitRow retryAt={turn.error.retryAt} retry={retry} />;
    case "key-invalid":
      return (
        <ErrorBanner title={t("sidepanel.chat.error.keyInvalidFor", { provider: turn.provider ?? t("sidepanel.chat.error.currentProvider") })}>
          <button type="button" onClick={openPortalSettings} className="underline">
            {t("sidepanel.chat.error.openSettings")}
          </button>
        </ErrorBanner>
      );
    case "quota":
      return (
        <ErrorBanner title={t("sidepanel.chat.error.quota")}>
          <button type="button" onClick={openPortalSettings} className="underline">
            {t("sidepanel.chat.error.openSettings")}
          </button>
        </ErrorBanner>
      );
    case "not-saved":
      return (
        <div data-rh-notice="not-saved" className="rounded-md border border-amber-500/40 bg-amber-500/10 p-2 text-[11px]">
          <span className="inline-flex items-center gap-1 font-medium">
            <ShieldOff size={12} aria-hidden /> {t("sidepanel.chat.error.notSaved")}
          </span>
          <div className="mt-1 flex gap-2">
            {retry && (
              <NoticeButton onClick={retry} icon={<RefreshCw size={11} aria-hidden />}>{t("sidepanel.chat.retry")}</NoticeButton>
            )}
          </div>
        </div>
      );
    case "busy":
      return null; // busy renders as a MODAL from the store, not in-turn
    case "session-purge":
      return null; // panel already navigated to the sign-in view
    case "no-key":
      // F04-C2: no active key → say so + deep-link the portal `/settings`
      // vault (same openPortalSettings path the quota policy uses).
      return (
        <ErrorBanner title={t("sidepanel.chat.error.noKey")}>
          <span className="flex flex-wrap items-center gap-2">
            <button type="button" onClick={openPortalSettings} className="underline">
              {t("sidepanel.chat.error.openVault")}
            </button>
            {retry && (
              <NoticeButton onClick={retry} icon={<RefreshCw size={11} aria-hidden />}>{t("sidepanel.chat.retry")}</NoticeButton>
            )}
          </span>
        </ErrorBanner>
      );
    case "upstream":
    case "catch-all":
    default:
      return (
        <ErrorBanner title={turn.error.detail || t("sidepanel.chat.error.generic")} description={t("sidepanel.chat.error.code", { code: turn.error.code })}>
          {retry && (
              <NoticeButton onClick={retry} icon={<RefreshCw size={11} aria-hidden />}>{t("sidepanel.chat.retry")}</NoticeButton>
            )}
        </ErrorBanner>
      );
  }
}

function NoticeButton({ onClick, icon, children }: { onClick: () => void; icon: React.ReactNode; children: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="inline-flex items-center gap-1 rounded border border-border bg-card px-1.5 py-0.5 text-[11px] hover:bg-accent"
    >
      {icon}
      {children}
    </button>
  );
}

function ChatMessageItemImpl(props: {
  turn: ChatTurn;
  sessionId: string;
  tabId: number;
  /** For Retry — rebuilds the exact same request (BE has no resume API). */
  retryParams: Omit<RunTurnParams, "prompt">;
}) {
  const { turn, sessionId, tabId, retryParams } = props;
  const { t } = useTranslation();
  const [copied, setCopied] = useState(false);
  const isUser = turn.role === "user";
  // Inline [UNCERTAIN] (BR-13) is derived at display time — distinct from
  // the done event's uncertainty_flag metadata (both get amber badges).
  const inlineUncertain = turn.uncertain || /\[UNCERTAIN\]/.test(turn.text);

  const handleCopy = useCallback(() => {
    void copyTurnText(turn.text).then((ok) => {
      if (ok) {
        setCopied(true);
        setTimeout(() => setCopied(false), 1500);
      }
    });
  }, [turn.text]);

  // L9: Retry re-streams the question THIS answer belongs to — the user turn
  // right before it, not the latest one (BE creates a NEW message; the old
  // partial stays). Quick-action answers have no replayable question: their
  // Retry is hidden (the in-page action is re-run from the page).
  const canRetry = useChatStore(
    (state) =>
      !isUser && questionForAnswer(state.conversations[sessionId]?.turns ?? [], turn.id) !== null,
  );
  const retryAction = useCallback(() => {
    const turns = useChatStore.getState().getConversation(sessionId).turns;
    const question = questionForAnswer(turns, turn.id);
    if (question) void retryTurn(retryParams, question);
  }, [retryParams, sessionId, turn.id]);
  const retry = canRetry ? retryAction : null;

  return (
    <article
      data-rh-message=""
      data-role={turn.role}
      data-ephemeral={turn.ephemeral || undefined}
      className={"flex flex-col gap-1 " + (isUser ? "items-end" : "items-start")}
    >
      {/* Bubble */}
      <div
        className={
          "max-w-full rounded-2xl px-3 py-2 text-[13px] " +
          (isUser
            ? "rounded-br-sm bg-primary text-primary-foreground"
            : "rounded-bl-sm border border-border bg-card text-foreground")
        }
      >
        {/* Badges row — always visible so state is never color-only (WCAG). */}
        <div className="mb-1 flex flex-wrap items-center gap-1 text-[10px] text-muted-foreground">
          {turn.ephemeral && (
            <span data-rh-badge="ephemeral" className="inline-flex items-center gap-0.5 rounded-full border border-border px-1.5 py-px">
              <Eye size={10} aria-hidden /> {t("sidepanel.chat.badge.ephemeral")}
            </span>
          )}
          {!isUser && turn.model && (
            <span data-rh-badge="model" className="rounded-full border border-border px-1.5 py-px">
              {turn.model}
            </span>
          )}
          {inlineUncertain && (
            <span data-rh-badge="uncertain" className="inline-flex items-center gap-0.5 rounded-full border border-amber-500/50 bg-amber-500/10 px-1.5 py-px text-amber-600">
              <AlertTriangle size={10} aria-hidden /> {t("sidepanel.chat.badge.uncertain")}
            </span>
          )}
          {turn.uncertaintyFlag && !inlineUncertain && (
            <span data-rh-badge="uncertainty-flag" className="inline-flex items-center gap-0.5 rounded-full border border-amber-500/50 bg-amber-500/10 px-1.5 py-px text-amber-600">
              <AlertTriangle size={10} aria-hidden /> {t("sidepanel.chat.badge.uncertaintyFlag")}
            </span>
          )}
        </div>

        {isUser ? (
          <p className="whitespace-pre-wrap break-words">{turn.text}</p>
        ) : (
          <MarkdownViewer text={turn.text} streaming={turn.streaming} />
        )}

        {/* Nullable token chip — renders ONLY with values (contract §2.6). */}
        {!isUser && !turn.streaming && turn.tokens && turn.tokens.total !== null && (
          <div data-rh-token-chip="" className="mt-1 inline-flex items-center gap-1 text-[10px] text-muted-foreground">
            <Clock size={10} aria-hidden />
            {turn.tokens.total} tokens
            {turn.tokens.input !== null && turn.tokens.output !== null
              ? ` ${t("sidepanel.chat.tokensSplit", { input: turn.tokens.input, output: turn.tokens.output })}`
              : ""}
          </div>
        )}
      </div>

      {/* State notices (assistant turns only). */}
      {!isUser && (
        <>
          {turn.incomplete && (
            <div data-rh-notice="incomplete" className="inline-flex items-center gap-1 rounded-md border border-amber-500/40 bg-amber-500/10 px-2 py-1 text-[11px] text-amber-600">
              <AlertTriangle size={11} aria-hidden />
              {t("sidepanel.chat.notice.incomplete")}
            </div>
          )}
          {turn.interrupted && (
            <div data-rh-notice="interrupted" className="inline-flex items-center gap-1 rounded-md border border-amber-500/40 bg-amber-500/10 px-2 py-1 text-[11px] text-amber-600">
              <PauseCircle size={11} aria-hidden />
              {t("sidepanel.chat.notice.interrupted")}
              {retry && (
              <NoticeButton onClick={retry} icon={<RefreshCw size={11} aria-hidden />}>{t("sidepanel.chat.retry")}</NoticeButton>
            )}
            </div>
          )}
          {turn.notSaved && (
            <div data-rh-notice="not-saved" className="inline-flex items-center gap-1 rounded-md border border-amber-500/40 bg-amber-500/10 px-2 py-1 text-[11px] text-amber-600">
              <ShieldOff size={11} aria-hidden /> {t("sidepanel.chat.notice.notSavedCopy")}
              <NoticeButton onClick={handleCopy} icon={copied ? <Check size={11} aria-hidden /> : <Copy size={11} aria-hidden />}>
                {copied ? t("sidepanel.chat.copied") : t("sidepanel.chat.copy")}
              </NoticeButton>
            </div>
          )}
          <TurnErrorRow turn={turn} retry={retry} />

          {/* Citation pills (BE stream events; unique by source_id). */}
          {turn.citations.length > 0 && (
            <div data-rh-citations="" className="flex max-w-full flex-wrap gap-1">
              {turn.citations.map((citation) => (
                <CitationPill key={citation.source_id} citation={citation} tabId={tabId} />
              ))}
            </div>
          )}

          {/*
            FE-14 feedback widget — only for COMPLETED assistant turns that
            carry a BE message_id. Hidden entirely for Privacy-Mode (ephemeral,
            no record → 404 guaranteed), "Not saved" (PERSISTENCE_FAILED),
            errored/interrupted turns (no done event → no id) and while
            streaming. The ephemeral badge above already marks Privacy turns.
          */}
          {!turn.streaming &&
            !turn.ephemeral &&
            !turn.notSaved &&
            !turn.error &&
            !turn.interrupted &&
            typeof turn.messageId === "string" &&
            turn.messageId !== "" && <FeedbackWidget messageId={turn.messageId} />}
        </>
      )}
    </article>
  );
}

export const ChatMessageItem = memo(ChatMessageItemImpl);
