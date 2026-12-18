/**
 * Quick-action runner (FE-33) — streams Explain/Summarize/Translate/Simplify
 * results IN-PAGE from the content script.
 *
 * Architecture (Spec v2 §3.3 + ADR-02):
 *  - Quick actions NO LONGER dispatch to the Side Panel — the result renders
 *    as a single in-page toast (QuickActionToast) while the SAME turn is
 *    always recorded into the page's chat session (`readhead.chat.<sessionId>`
 *    via chatTurnRecorder read-modify-write merges; the panel adopts external
 *    writes for its active session).
 *  - SSE stays in a UI document context (ADR-02): the content script IS a
 *    document context; the background worker never streams.
 *  - The reading session id resolves through the SHARED per-tab registry
 *    (`tabSession.ts`) so toast turns land in the panel's conversation.
 *  - Gates: master switch (FE-41), domain blacklist (FE-16), online (offline
 *    → the FE-17 offline notice, NO quick-action toast), signed-in (unauth →
 *    the panel owns the login view, mirroring FE-07), pre-flight sensitive
 *    scan (FE-16, fail-closed D3) — every blocked gate shows a reason,
 *    NEVER a blank toast.
 *  - `chat` ("Hỏi AI") is NOT routed here: it opens the chat surface with
 *    the selection staged as the page draft (Spec v2 §3.3).
 *  - Closing/replacing the toast NEVER cancels the stream (background-tab
 *    rule); the runner keeps recording through generation-guarded updates.
 *    Only `abortQuickActions()` cancels: master switch OFF, domain block,
 *    SPA navigation (bug L5).
 */
import { ApiError } from "@/shared/services/apiClient";
import {
  StreamInterruptedError,
  streamAI,
} from "@/shared/services/sseStreamReader";
import { buildStreamPayload, errorPolicyFor } from "@/shared/services/aiStreamPolicy";
import { pageIdentityKey } from "@/shared/services/pageIdentity";
import { getStorageAdapter, STORAGE_KEYS } from "@/shared/services/storageAdapter";
import { currentIdentity } from "@/shared/services/identity";
import { getMasterEnabled } from "@/shared/services/masterSwitch";
import { isBlacklistedUrl } from "@/shared/services/domainBlacklist";
import { getOrCreateTabSessionId } from "@/shared/services/tabSession";
import { preFlightScan } from "@/shared/services/preflight";
import { generateQuiz } from "@/shared/services/quizGeneration";
import {
  loadConversationId,
  recordConversationId,
  recordQuizTurn,
  recordTurnEnd,
  recordTurnStart,
} from "@/shared/services/chatTurnRecorder";
import { currentIdentity as currentIdentityForIndex } from "@/shared/services/identity";
import { rememberConversationForUrl } from "@/shared/services/conversationUrlIndex";
import { translate } from "@/shared/i18n";
import { countWords, MIN_QUIZ_SOURCE_WORDS } from "@/shared/types/quiz";
import type { Citation, StreamEvent } from "@/shared/types/ai";
import type { Settings } from "@/shared/types/settings";
import type { ReadHeadAction } from "@/shared/types/messages";
import type {
  QuickActionToastController,
  QuickActionToastState,
} from "./QuickActionToast";
import type { QuizToastController } from "./QuizToast";

/** Chat timeline text for the recorded user turn. */
function userTurnLabel(action: ReadHeadAction, selected: string): string {
  const label = translate(`extension.bubble.${action}`, { defaultValue: action });
  if (!selected) {
    // No selection: "summarize" means the whole extracted article.
    return action === "summarize" ? translate("extension.bubble.wholeArticle", { label }) : label;
  }
  // Owner bug 15/12: a selection-scoped summarize records the SELECTION
  // turn ("Tóm tắt: \"…\""), never the whole-article label.
  const snippet = selected.length > 200 ? `${selected.slice(0, 200)}…` : selected;
  return `${label}: "${snippet}"`;
}

/**
 * Toast copy for session-ending codes (bug L4): the purge protocol signs the
 * reader out, so the toast must say why instead of spinning forever.
 */
function sessionEndedDetail(code: string): string {
  return code === "USER_SUSPENDED"
    ? translate("extension.toast.accountSuspended", {
        defaultValue: "Tài khoản đã bị khóa — liên hệ quản trị viên.",
      })
    : translate("extension.toast.sessionEnded", {
        defaultValue: "Phiên đăng nhập đã hết — hãy mở khung chat để đăng nhập lại.",
      });
}

/**
 * G3: reader-facing toast copy for a stream/handshake error — the same
 * ERROR_POLICY mapping the chat surface uses, instead of the raw (English)
 * backend `detail`. Unmapped codes keep the backend detail as before.
 */
export function toastErrorFor(
  code: string,
  detail: string | null | undefined,
): Pick<QuickActionToastState, "errorDetail" | "errorAction"> {
  switch (errorPolicyFor(code)) {
    case "no-key":
      return {
        errorDetail: translate("extension.toast.noKey", {
          defaultValue: "Chưa có API key đang bật cho provider này.",
        }),
        errorAction: "open-settings",
      };
    case "key-invalid":
      return {
        errorDetail: translate("extension.toast.keyInvalid", {
          defaultValue: "API key không hợp lệ — kiểm tra lại trong Cài đặt.",
        }),
        errorAction: "open-settings",
      };
    case "quota":
      return {
        errorDetail: translate("extension.toast.quota", {
          defaultValue: "Đã vượt hạn mức của API key.",
        }),
        errorAction: "open-settings",
      };
    case "tab-mismatch":
      return {
        errorDetail: translate("extension.toast.tabMismatch", {
          defaultValue: "Hội thoại này thuộc về một trang khác — hãy thử lại trên trang này.",
        }),
        errorAction: null,
      };
    case "rate-limit":
      return {
        errorDetail: translate("extension.toast.rateLimited", {
          defaultValue: "Bạn đang gửi quá nhanh — hãy đợi một lát rồi thử lại.",
        }),
        errorAction: null,
      };
    default:
      return {
        errorDetail:
          detail || code || translate("extension.toast.error", { defaultValue: "Có lỗi xảy ra" }),
        errorAction: null,
      };
  }
}

async function readSettings(): Promise<Settings | null> {
  try {
    return await getStorageAdapter().get<Settings>(STORAGE_KEYS.settings);
  } catch {
    return null;
  }
}

async function readActiveModel(settings: Settings | null): Promise<{
  provider: string | null;
  model: string | null;
}> {
  try {
    const persisted = await getStorageAdapter().get<{ provider: string; model: string }>(
      STORAGE_KEYS.activeModel,
    );
    if (persisted?.provider && persisted?.model) return persisted;
  } catch {
    // fall through to BE defaults
  }
  return {
    provider: settings?.default_provider ?? null,
    model: settings?.default_model ?? null,
  };
}

export interface QuickActionRunnerDeps {
  resolveTabId: () => Promise<number | null>;
  /** Cached FE-08 extraction text for the page (null = protected page). */
  getPageContent: () => string | null;
  toast: QuickActionToastController;
  /** FE-17 offline notice — quick actions NEVER toast while offline. */
  notifyOffline: () => void;
  /**
   * Unauth fallback: open the chat surface (FE-34 mode-aware — the bubble
   * hosts the same SidePanelApp, so its wizard owns the login view too).
   */
  openSidePanel: () => Promise<void>;
  /** FE-17 purge protocol mirror (session-revoked error codes). */
  purgeSession: (reason: "logout" | "unauthorized" | "password-reset") => void;
  /**
   * FE-36: the interactive quiz toast — selection-gen + auto-gen render
   * here (single slot, like the quick-action toast).
   */
  quizToast: QuizToastController;
}

/**
 * In-flight quick-action streams of this frame (bug L5). The master switch
 * OFF, a domain block and an SPA navigation must cancel client-side AI
 * requests (shared-backend guide: "hủy các request AI phía client đang
 * chạy") — a throwaway signal made every stream unstoppable.
 */
const activeRuns = new Set<AbortController>();

/** Cancel every running quick-action stream (partial text settles quietly). */
export function abortQuickActions(): void {
  for (const controller of activeRuns) controller.abort();
  activeRuns.clear();
}

export function createQuickActionRunner(deps: QuickActionRunnerDeps) {
  return async function runQuickAction(
    action: Exclude<ReadHeadAction, "chat">,
    selectedText: string,
  ): Promise<void> {
    if (!(await getMasterEnabled())) return; // FE-41: no new AI activity
    if (!navigator.onLine) {
      deps.notifyOffline(); // Spec §3.3: offline → the FE-17 toast, not this one
      return;
    }
    if (!(await currentIdentity())) {
      await deps.openSidePanel(); // panel owns the login view (FE-07 rule)
      return;
    }

    const settings = await readSettings();
    // FE-16 defense in depth: the frame gate already booted, re-check anyway.
    if (isBlacklistedUrl(location.href, settings?.blacklisted_domains ?? [])) return;

    const selected = selectedText.trim();
    const pageContent = deps.getPageContent();
    // Owner bug 15/12: a live selection scopes the summary to THAT passage;
    // no selection keeps the whole-article summarize.
    const summarizeSelection = action === "summarize" && selected.length > 0;
    const label = summarizeSelection
      ? translate("extension.bubble.summarizeSelection", { defaultValue: "Tóm tắt đoạn chọn" })
      : translate(`extension.bubble.${action}`, { defaultValue: action });

    // FE-36: "Quiz" — gen từ bài chọn (`page_text` = selection, BE yêu cầu
    // ≥20 từ; chip đã disable dưới ngưỡng, runner re-guard). quizGeneration
    // tự chạy pre-flight riêng → quiz toast tương tác + client-side card.
    if (action === "quiz") {
      await runQuizGeneration(selected);
      return;
    }

    // Summarize works on the extracted article — or on the live selection
    // (owner bug 15/12). Without either the request would be blank — show
    // the reason, never a blank toast.
    if (action === "summarize" && !summarizeSelection && !pageContent) {
      deps.toast.begin({
        actionLabel: label,
        status: "error",
        text: "",
        errorDetail: translate("extension.toast.extractionUnavailable", {
          defaultValue: "Không trích xuất được nội dung trang này.",
        }),
        messageId: null,
      });
      return;
    }
    if (action !== "summarize" && !selected) return; // nothing to act on

    // FE-16 pre-flight (fail-closed): scan ALL outbound text before ANY
    // turn row or network request. Blocked gates show the reason; nothing
    // is recorded and nothing is sent.
    const outbound =
      action === "summarize" && !summarizeSelection
        ? [{ label: "page" as const, content: pageContent, editable: false }]
        : [{ label: "selection" as const, content: selected, editable: false }];
    const outcome = await preFlightScan(outbound);
    if (outcome.kind !== "pass") {
      const detail =
        outcome.kind === "unavailable"
          ? translate("extension.toast.scanUnavailable", {
              defaultValue: "Kiểm tra bảo mật tạm thời không khả dụng — yêu cầu chưa được gửi.",
            })
          : translate("extension.toast.sensitiveBlocked", {
              defaultValue: "Phát hiện nội dung nhạy cảm — yêu cầu đã bị chặn.",
            });
      deps.toast.begin({
        actionLabel: label,
        status: "error",
        text: "",
        errorDetail: detail,
        messageId: null,
      });
      return;
    }

    const tabId = (await deps.resolveTabId()) ?? -1;
    // L1: one reading session per PAGE of the tab — a link followed in the
    // same tab never continues the previous page's conversation.
    const sessionId = await getOrCreateTabSessionId(getStorageAdapter(), tabId, location.href);
    const privacyMode = settings?.privacy_mode_enabled === true;
    const conversationId = privacyMode ? null : await loadConversationId(sessionId);
    const activeModel = await readActiveModel(settings);

    const payload = buildStreamPayload({
      prompt: "",
      readingSessionId: sessionId,
      tabId,
      // F11-C9: the BE conversation's page_url keys resumption — keep it
      // fragment-free so the URL index (same identity rule) matches.
      pageUrl: pageIdentityKey(location.href),
      pageTitle: document.title || null,
      // Owner bug 15/12: the page snapshot ships ONLY for the whole-article
      // summarize — a selection-scoped one sends just the selected passage
      // (BE fences `selected_text` as the sole source when page_content is
      // absent), so the model summarizes the passage, not the page.
      pageContent: action === "summarize" && !summarizeSelection ? pageContent : null,
      conversationId,
      provider: activeModel.provider,
      model: activeModel.model,
      ephemeralHistory: [],
      task: action,
      selectedText:
        action === "summarize" ? (summarizeSelection ? selected : null) : selected,
      targetLanguage: action === "translate" ? (settings?.target_language ?? null) : undefined,
    });

    // Single-slot toast; the generation token makes this runner's updates
    // no-ops once the user closes/replaces the toast (the stream itself
    // continues into the session chat — Spec §3.3 background-tab rule).
    const generation = deps.toast.begin({
      actionLabel: label,
      status: "streaming",
      text: "",
      errorDetail: null,
      messageId: null,
    });
    const push = (state: Partial<QuickActionToastState>): void => {
      deps.toast.update(generation, {
        actionLabel: label,
        status: "streaming",
        text,
        errorDetail: null,
        messageId: null,
        errorAction: null,
        ...state,
      });
    };

    let text = "";
    const citations: Citation[] = [];
    let turnIds: { userTurnId: string; assistantTurnId: string } | null = null;
    if (!privacyMode) {
      // Privacy Mode: ephemeral display only — NEVER persisted (contract §2.4).
      turnIds = await recordTurnStart(sessionId, userTurnLabel(action, selected));
    }

    const controller = new AbortController();
    activeRuns.add(controller);
    try {
      await streamAI(payload, controller.signal, (event: StreamEvent) => {
        if (event.type === "token") {
          text += event.data.content;
          push({});
          return;
        }
        if (event.type === "citation") {
          if (!citations.some((c) => c.source_id === event.data.source_id)) {
            citations.push(event.data);
          }
          return;
        }
        if (event.type === "start") {
          if (!privacyMode) {
            void recordConversationId(sessionId, event.data.conversation_id);
            // FE-35: remember the URL→conversation mapping so a later visit
            // to this URL auto-rebinds (best-effort, never breaks the toast).
            void (async () => {
              try {
                const identity = await currentIdentityForIndex();
                if (identity) {
                  await rememberConversationForUrl(identity.userId, location.href, event.data.conversation_id);
                }
              } catch {
                // Index writes are best-effort.
              }
            })();
          }
          return;
        }
        if (event.type === "done") {
          if (turnIds) {
            void recordTurnEnd(sessionId, turnIds.assistantTurnId, {
              text,
              citations,
              doneMeta: event.data,
            });
          }
          push({ status: "done", messageId: event.data.message_id });
          return;
        }
        // event.type === "error" — partial text is NEVER discarded.
        if (turnIds) {
          void recordTurnEnd(sessionId, turnIds.assistantTurnId, { text, error: event.data });
        }
        if (errorPolicyFor(event.data.code) === "session-purge") {
          // Session revoked: mirror the panel's purge protocol (FE-17) and
          // SETTLE the toast — never leave it spinning (bug L4).
          push({ status: "error", errorDetail: sessionEndedDetail(event.data.code) });
          void deps.purgeSession("unauthorized");
          return;
        }
        push({ status: "error", ...toastErrorFor(event.data.code, event.data.detail) });
      });
    } catch (error) {
      if (error instanceof ApiError) {
        if (turnIds) {
          void recordTurnEnd(sessionId, turnIds.assistantTurnId, {
            text,
            error: { code: error.code, detail: error.message },
          });
        }
        if (errorPolicyFor(error.code) === "session-purge") {
          push({ status: "error", errorDetail: sessionEndedDetail(error.code) });
          void deps.purgeSession("unauthorized");
          return;
        }
        push({ status: "error", ...toastErrorFor(error.code, error.message) });
        return;
      }
      if (error instanceof StreamInterruptedError) {
        // Silent disconnect: partial text settles with an interrupted badge
        // in the conversation; the toast shows the failure (no auto-retry).
        if (turnIds) {
          void recordTurnEnd(sessionId, turnIds.assistantTurnId, { text, interrupted: true });
        }
        push({
          status: "error",
          errorDetail: translate("extension.toast.interrupted", {
            defaultValue: "Kết nối bị gián đoạn — phần đã nhận vẫn được lưu.",
          }),
        });
        return;
      }
      // AbortError or unknown: settle the partial text quietly.
      if (turnIds) {
        void recordTurnEnd(sessionId, turnIds.assistantTurnId, { text, settled: true });
      }
      push({ status: "done", messageId: null });
    } finally {
      activeRuns.delete(controller);
    }
  };

  /**
   * FE-36: generate a quiz from the SELECTION (`page_text` = selection) and
   * open the interactive QuizToast. The generated quiz is recorded as a
   * CLIENT-SIDE card turn in the session chat ("Xem trong hội thoại").
   */
  async function runQuizGeneration(selected: string): Promise<void> {
    const label = translate("extension.bubble.quiz", { defaultValue: "Quiz" });
    if (countWords(selected) < MIN_QUIZ_SOURCE_WORDS) {
      deps.toast.begin({
        actionLabel: label,
        status: "error",
        text: "",
        errorDetail: translate("extension.bubble.quizTooShort", {
          minWords: MIN_QUIZ_SOURCE_WORDS,
          defaultValue: "Cần tối thiểu {{minWords}} từ để tạo quiz",
        }),
        messageId: null,
      });
      return;
    }

    const outcome = await generateQuiz({
      // F11-C9: quiz rows key on page identity — no fragment.
      pageUrl: pageIdentityKey(location.href),
      pageTitle: document.title || null,
      pageText: selected,
      minWords: MIN_QUIZ_SOURCE_WORDS,
    });
    if (!outcome.ok) {
      switch (outcome.kind) {
        case "sensitive":
          return; // the shared strong-warning modal is already open
        case "offline":
          deps.notifyOffline();
          return;
        case "too-short":
          deps.toast.begin({
            actionLabel: label,
            status: "error",
            text: "",
            errorDetail: translate("extension.bubble.quizTooShort", {
              minWords: outcome.minWords,
              defaultValue: "Cần tối thiểu {{minWords}} từ để tạo quiz",
            }),
            messageId: null,
          });
          return;
        default:
          deps.toast.begin({
            actionLabel: label,
            status: "error",
            text: "",
            errorDetail:
              "detail" in outcome
                ? outcome.detail ||
                  translate("extension.toast.error", { defaultValue: "Có lỗi xảy ra" })
                : translate("extension.toast.error", { defaultValue: "Có lỗi xảy ra" }),
            messageId: null,
          });
          return;
      }
    }

    const tabId = (await deps.resolveTabId()) ?? -1;
    const sessionId = await getOrCreateTabSessionId(getStorageAdapter(), tabId, location.href);
    const settings = await readSettings();
    // Privacy Mode: no persisted trail — the toast still answers, the chat
    // card is skipped (the quiz itself lives in Redis ~30 min per contract).
    if (settings?.privacy_mode_enabled !== true) {
      await recordQuizTurn(sessionId, {
        quizId: outcome.quizId,
        questionCount: outcome.questions.length,
        source: "selection",
      });
    }
    deps.quizToast.show({
      quizId: outcome.quizId,
      questions: outcome.questions,
      sourceLabel: label,
    });
  }
}

