/**
 * PromptInputBox (FE-12) — auto-resizing composer with character count
 * (≤2000 per contract §2.4), "Ask about page" pill, submit button, and the
 * Privacy-Mode badge while `privacy_mode_enabled` is ON (extension-surfaces
 * §3.5). The draft persists through the tab-context store (FE-05 draft
 * survival) so panel close/update never loses typed text.
 */
import { useCallback, useEffect, useRef } from "react";
import { Eye, Send } from "lucide-react";
import { useTabContextStore } from "@/shared/stores/useTabContextStore";
import { MAX_USER_PROMPT_CHARS } from "@/extension/sidepanel/streamRunner";
import { deleteDraft, scheduleDraftSave } from "@/shared/services/draftRecoveryService";
import { isImeComposing } from "@/shared/utils/keyboard";
import { translate, useTranslation } from "@/shared/i18n";

/** The "Ask about this page" pill prompt, in the active UI language. */
export const askAboutPagePrompt = (): string => translate("sidepanel.composer.askPagePrompt");

export interface ComposerSubmitHooks {
  /** G1: call as soon as the turn is accepted (stream `start`). */
  onStarted: () => void;
}

export function PromptInputBox(props: {
  disabled?: boolean;
  /**
   * G1: an answer is streaming for this session — Send is locked (a second
   * send would only hit 409 CONVERSATION_BUSY) but typing stays possible.
   */
  busy?: boolean;
  privacyMode: boolean;
  /**
   * Returns whether the turn actually started — only then is the draft
   * consumed. `hooks.onStarted` lets the caller consume it at stream start
   * instead of when the whole answer has arrived.
   */
  onSubmit: (prompt: string, hooks: ComposerSubmitHooks) => boolean | Promise<boolean>;
}) {
  const { disabled, busy, privacyMode, onSubmit } = props;
  const { t } = useTranslation();
  const draft = useTabContextStore((state) => state.draft);
  const setDraft = useTabContextStore((state) => state.setDraft);
  const composerFocus = useTabContextStore((state) => state.composerFocus);
  const pageUrl = useTabContextStore((state) => state.pageUrl);
  const readingSessionId = useTabContextStore((state) => state.readingSessionId);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  // Auto-resize (jsdom reports 0 — real Chrome drives the growth).
  useEffect(() => {
    const node = textareaRef.current;
    if (!node) return;
    node.style.height = "auto";
    node.style.height = `${Math.min(120, Math.max(38, node.scrollHeight))}px`;
  }, [draft]);

  // FE-17 continuous autosave: every keystroke re-arms a 300ms debounced
  // write under `draft_<hash(page_url)>` (unified scheme — survives closed-
  // tab restore and browser relaunch). No-op when no page context exists.
  useEffect(() => {
    if (!pageUrl) return;
    if (draft === "") return; // emptying is handled by submit/clear deletes
    scheduleDraftSave(pageUrl, draft, readingSessionId);
    return () => undefined;
  }, [draft, pageUrl, readingSessionId]);

  // FE-16 "Edit & Remove": focus the composer and select the flagged range
  // so the offending tokens are highlighted for easy deletion (draft intact).
  useEffect(() => {
    if (!composerFocus) return;
    const node = textareaRef.current;
    if (!node) return;
    node.focus();
    const start = Math.min(composerFocus.start, node.value.length);
    const end = Math.min(composerFocus.end, node.value.length);
    node.setSelectionRange(start, end);
  }, [composerFocus]);

  const submit = useCallback(() => {
    const text = draft.trim();
    if (!text || disabled || busy) return;
    // F04-C7 (validation 14/12): the draft is consumed ONLY when the turn
    // actually starts streaming. A blocked turn (preflight, 422 validation,
    // master off, busy) keeps the composer + persisted draft intact — the
    // user edits and re-sends instead of retyping from scratch.
    // G1: consumed at stream START (not when the answer ends), and only if
    // the composer still holds the sent text — anything typed meanwhile is
    // the reader's next question and must survive.
    let consumed = false;
    const consume = (): void => {
      if (consumed) return;
      consumed = true;
      if (useTabContextStore.getState().draft.trim() !== text) return;
      setDraft("");
      // FE-17: the draft was consumed by the send — remove the saved copy.
      if (pageUrl) void deleteDraft(pageUrl);
    };
    const started = onSubmit(text, { onStarted: consume });
    void Promise.resolve(started).then((ok) => {
      if (ok) consume();
    });
  }, [draft, disabled, busy, onSubmit, setDraft, pageUrl]);

  return (
    <div
      data-rh-composer=""
      className="border-t border-border bg-card px-3 py-2"
    >
      {privacyMode && (
        <div
          data-rh-privacy-badge=""
          className="mb-1.5 inline-flex items-center gap-1 rounded-full border border-border px-2 py-0.5 text-[10px] text-muted-foreground"
        >
          <Eye size={10} aria-hidden /> {t("sidepanel.composer.privacy")}
        </div>
      )}
      <div className="flex items-end gap-2">
        <div className="flex-1">
          <textarea
            ref={textareaRef}
            data-rh-composer-input=""
            aria-label={t("sidepanel.composer.inputLabel")}
            rows={1}
            value={draft}
            disabled={disabled}
            maxLength={MAX_USER_PROMPT_CHARS}
            placeholder={t("sidepanel.composer.placeholder")}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={(event) => {
              // G2: Enter while an IME is composing commits the word — never send.
              if (event.key === "Enter" && !event.shiftKey && !isImeComposing(event)) {
                event.preventDefault();
                submit();
              }
            }}
            className="max-h-[120px] w-full resize-none rounded-lg border border-border bg-background px-2.5 py-2 text-[13px] outline-none focus-visible:ring-2 focus-visible:ring-ring"
          />
          <div className="mt-0.5 flex items-center justify-between text-[10px] text-muted-foreground">
            <button
              type="button"
              data-rh-pill="ask-page"
              onClick={() => setDraft(askAboutPagePrompt())}
              disabled={disabled}
              className="rounded-full border border-border px-2 py-0.5 hover:bg-accent disabled:opacity-50"
            >
              {t("sidepanel.composer.askPage")}
            </button>
            <span data-rh-char-count="" data-over={draft.length > MAX_USER_PROMPT_CHARS || undefined}>
              {draft.length}/{MAX_USER_PROMPT_CHARS}
            </span>
          </div>
        </div>
        <button
          type="button"
          data-rh-composer-send=""
          aria-label={t("sidepanel.chat.send")}
          onClick={submit}
          disabled={disabled || busy || draft.trim().length === 0}
          title={busy ? t("sidepanel.composer.busy") : undefined}
          className="mb-5 inline-flex items-center justify-center rounded-full bg-primary p-2 text-primary-foreground disabled:opacity-40"
        >
          <Send size={14} aria-hidden />
        </button>
      </div>
    </div>
  );
}
