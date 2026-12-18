/**
 * QuizToast (FE-36, Spec v2 §4.4) — the interactive quiz pop-up rendered
 * "dạng TOAST như nút nhanh" (§3.3) inside the CLOSED shadow overlay.
 *
 * The user answers right on the toast (§4.4) or opens the chat surface
 * ("Xem trong hội thoại") where the same quiz renders as a client-side
 * card (QuizInlineCard). Grading is once-only (`POST /quiz/{id}/submit`):
 *  - `400 QUIZ_ALREADY_SUBMITTED` → "already submitted" notice
 *  - `404 QUIZ_NOT_FOUND` (Privacy-Mode Redis TTL ~30 min) → "This quiz is
 *    no longer available"
 *
 * Single slot, like the quick-action toast (FE-33): a NEW quiz replaces the
 * previous one. Closing NEVER discards the turn — the client-side card is
 * already recorded into the session chat.
 */
import { StrictMode, useState } from "react";
import type { Root } from "react-dom/client";
import { createRoot } from "react-dom/client";
import {
  AlertCircle,
  CheckCircle2,
  ListChecks,
  Loader2,
  MessageSquareText,
  X,
} from "lucide-react";
import { ApiError, api } from "@/shared/services/apiClient";
import { translate } from "@/shared/i18n";
import type { QuizQuestion, QuizSubmitResponse } from "@/shared/types/quiz";

export interface QuizToastState {
  quizId: string;
  questions: QuizQuestion[];
  /** Chat timeline context — shown as the toast subtitle. */
  sourceLabel: string;
}

interface QuizToastProps {
  state: QuizToastState;
  onClose: () => void;
  onViewInConversation: () => void;
}

function QuizToast({ state, onClose, onViewInConversation }: QuizToastProps) {
  const [answers, setAnswers] = useState<Record<string, number>>({});
  const [submitting, setSubmitting] = useState(false);
  const [review, setReview] = useState<QuizSubmitResponse | null>(null);
  const [terminal, setTerminal] = useState<"already-submitted" | "not-found" | null>(null);
  const [errorDetail, setErrorDetail] = useState<string | null>(null);

  const answeredCount = Object.keys(answers).length;
  const allAnswered = state.questions.length > 0 && answeredCount === state.questions.length;

  const submit = async (): Promise<void> => {
    if (submitting || !allAnswered) return;
    setSubmitting(true);
    setErrorDetail(null);
    try {
      const data = await api<QuizSubmitResponse>(`/quiz/${state.quizId}/submit`, {
        method: "POST",
        json: { answers },
      });
      setReview(data);
    } catch (error) {
      if (error instanceof ApiError) {
        if (error.body?.code === "QUIZ_ALREADY_SUBMITTED") {
          setTerminal("already-submitted");
        } else if (error.body?.code === "QUIZ_NOT_FOUND") {
          setTerminal("not-found");
        } else {
          setErrorDetail(error.body?.detail ?? error.message);
        }
      } else {
        setErrorDetail(error instanceof Error ? error.message : String(error));
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      data-rh-quiz-toast=""
      role="dialog"
      aria-label={translate("extension.quizToast.title", { defaultValue: "Bài kiểm tra hiểu bài" })}
      style={{
        position: "fixed",
        right: "20px",
        bottom: "20px",
        zIndex: 2_147_483_000,
        // The overlay host is pointer-events:none — the quiz options, submit
        // and close buttons are interactive and must re-enable hit-testing
        // (real-stack E2E 2026-12-10: answers/submit were unclickable).
        pointerEvents: "auto",
        width: "min(380px, calc(100vw - 40px))",
        maxHeight: "min(520px, calc(100vh - 60px))",
        display: "flex",
        flexDirection: "column",
        gap: "8px",
        padding: "12px 14px",
        borderRadius: "12px",
        border: "1px solid hsl(var(--rh-border))",
        backgroundColor: "hsl(var(--rh-card))",
        color: "hsl(var(--rh-card-foreground))",
        boxShadow: "0 10px 30px rgba(0,0,0,0.18)",
        fontFamily: "system-ui, -apple-system, sans-serif",
        fontSize: "13px",
        lineHeight: 1.5,
      }}
    >
      {/* Header */}
      <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
        <ListChecks size={15} aria-hidden style={{ color: "hsl(var(--rh-primary))" }} />
        <span
          style={{
            fontWeight: 600,
            flex: 1,
            minWidth: 0,
            overflow: "hidden",
            textOverflow: "ellipsis",
            whiteSpace: "nowrap",
          }}
        >
          {translate("extension.quizToast.title", { defaultValue: "Bài kiểm tra hiểu bài" })}
          {state.sourceLabel ? ` — ${state.sourceLabel}` : ""}
        </span>
        <button
          type="button"
          data-rh-quiz-toast-close=""
          onClick={onClose}
          aria-label={translate("extension.toast.close", { defaultValue: "Đóng" })}
          style={{
            display: "inline-flex",
            border: "none",
            background: "transparent",
            color: "hsl(var(--rh-muted-foreground))",
            cursor: "pointer",
            padding: "2px",
            borderRadius: "6px",
          }}
        >
          <X size={15} aria-hidden />
        </button>
      </div>

      {/* Body: interactive questions / review / terminal states */}
      <div
        data-rh-quiz-toast-body=""
        style={{ overflowY: "auto", display: "flex", flexDirection: "column", gap: "10px" }}
      >
        {review ? (
          <div data-rh-quiz-toast-review="">
            <div style={{ display: "flex", alignItems: "center", gap: "6px", fontWeight: 600 }}>
              <CheckCircle2 size={15} aria-hidden style={{ color: "var(--rh-status-success)" }} />
              {translate("extension.quizToast.reviewScore", {
                score: review.score,
                total: review.total,
                defaultValue: "Kết quả: {{score}}/{{total}} đúng",
              })}
            </div>
            <ol style={{ margin: "6px 0 0", paddingLeft: "18px", display: "flex", flexDirection: "column", gap: "4px" }}>
              {review.review.map((item, index) => (
                <li key={item.question_id} style={{ display: "flex", gap: "6px", alignItems: "flex-start" }}>
                  {item.is_correct ? (
                    <CheckCircle2 size={13} aria-hidden style={{ color: "var(--rh-status-success)", flexShrink: 0, marginTop: 2 }} />
                  ) : (
                    <AlertCircle size={13} aria-hidden style={{ color: "var(--rh-status-error)", flexShrink: 0, marginTop: 2 }} />
                  )}
                  <span>
                    {translate("extension.quizToast.questionLabel", {
                      index: index + 1,
                      defaultValue: "Câu {{index}}",
                    })}
                    {item.explanation ? ` — ${item.explanation}` : ""}
                  </span>
                </li>
              ))}
            </ol>
          </div>
        ) : terminal === "already-submitted" ? (
          <div
            data-rh-quiz-toast-already=""
            role="alert"
            style={{ display: "flex", alignItems: "flex-start", gap: "6px", color: "hsl(var(--rh-muted-foreground))" }}
          >
            <CheckCircle2 size={14} aria-hidden style={{ color: "var(--rh-status-success)", flexShrink: 0, marginTop: 2 }} />
            {translate("extension.quizToast.alreadySubmitted", {
              defaultValue: "Bài này đã được nộp trước đó — xem lại trong hội thoại.",
            })}
          </div>
        ) : terminal === "not-found" ? (
          <div
            data-rh-quiz-toast-unavailable=""
            role="alert"
            style={{ display: "flex", alignItems: "flex-start", gap: "6px", color: "hsl(var(--rh-muted-foreground))" }}
          >
            <AlertCircle size={14} aria-hidden style={{ color: "var(--rh-status-warning)", flexShrink: 0, marginTop: 2 }} />
            {translate("extension.quizToast.notAvailable", {
              defaultValue: "Bài kiểm tra này không còn khả dụng.",
            })}
          </div>
        ) : (
          <>
            <ol
              data-rh-quiz-toast-questions=""
              style={{ margin: 0, paddingLeft: 0, listStyle: "none", display: "flex", flexDirection: "column", gap: "10px" }}
            >
              {state.questions.map((question, index) => (
                <li key={question.question_id} style={{ display: "flex", flexDirection: "column", gap: "5px" }}>
                  <span style={{ fontWeight: 600 }}>
                    {translate("extension.quizToast.questionLabel", {
                      index: index + 1,
                      defaultValue: "Câu {{index}}",
                    })}
                    . {question.question_text}
                  </span>
                  <div role="radiogroup" aria-label={question.question_text} style={{ display: "flex", flexDirection: "column", gap: "4px" }}>
                    {question.options.map((option, optionIndex) => {
                      const selected = answers[String(question.question_id)] === optionIndex;
                      return (
                        <button
                          key={optionIndex}
                          type="button"
                          role="radio"
                          aria-checked={selected}
                          data-rh-quiz-toast-option=""
                          onClick={() =>
                            setAnswers((prev) => ({ ...prev, [String(question.question_id)]: optionIndex }))
                          }
                          style={{
                            textAlign: "left",
                            padding: "6px 9px",
                            borderRadius: "8px",
                            border: `1px solid ${selected ? "hsl(var(--rh-primary))" : "hsl(var(--rh-border))"}`,
                            backgroundColor: selected ? "hsl(var(--rh-primary) / 0.1)" : "transparent",
                            color: "inherit",
                            cursor: "pointer",
                            fontSize: "12.5px",
                          }}
                        >
                          {option}
                        </button>
                      );
                    })}
                  </div>
                </li>
              ))}
            </ol>
            {errorDetail && (
              <div role="alert" style={{ color: "var(--rh-status-error)", fontSize: "12px" }}>
                {errorDetail}
              </div>
            )}
          </>
        )}
      </div>

      {/* Footer: submit (answering) or view-in-conversation */}
      <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
        {!review && !terminal && (
          <button
            type="button"
            data-rh-quiz-toast-submit=""
            onClick={() => void submit()}
            disabled={!allAnswered || submitting}
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: "5px",
              padding: "5px 10px",
              borderRadius: "8px",
              border: "1px solid hsl(var(--rh-primary))",
              backgroundColor: "hsl(var(--rh-primary))",
              color: "hsl(var(--rh-primary-foreground))",
              fontSize: "12px",
              cursor: allAnswered && !submitting ? "pointer" : "not-allowed",
              opacity: allAnswered && !submitting ? 1 : 0.55,
            }}
          >
            {submitting && <Loader2 size={13} aria-hidden style={{ animation: "rh-toast-spin 1.2s linear infinite" }} />}
            {translate("extension.quizToast.submit", { defaultValue: "Nộp bài" })}
          </button>
        )}
        <button
          type="button"
          data-rh-quiz-toast-open=""
          onClick={onViewInConversation}
          style={{
            display: "inline-flex",
            alignItems: "center",
            gap: "5px",
            padding: "5px 9px",
            borderRadius: "8px",
            border: "1px solid hsl(var(--rh-border))",
            backgroundColor: "hsl(var(--rh-primary) / 0.1)",
            color: "hsl(var(--rh-primary))",
            fontSize: "12px",
            cursor: "pointer",
          }}
        >
          <MessageSquareText size={13} aria-hidden />
          <span>{translate("extension.toast.viewInConversation", { defaultValue: "Xem trong hội thoại" })}</span>
        </button>
        {!review && !terminal && (
          <span style={{ marginLeft: "auto", fontSize: "11px", color: "hsl(var(--rh-muted-foreground))" }}>
            {translate("extension.quizToast.progress", {
              answered: answeredCount,
              total: state.questions.length,
              defaultValue: "{{answered}}/{{total}} đã chọn",
            })}
          </span>
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Imperative mount controller (content script owns the lifecycle)
// ---------------------------------------------------------------------------

export interface QuizToastController {
  /** Show a NEW quiz (replaces the previous one — single slot). */
  show: (state: QuizToastState) => void;
  /** Close without discarding the recorded turn. */
  dismiss: () => void;
  isOpen: () => boolean;
}

export function mountQuizToast(options: {
  shadow: ShadowRoot;
  /** "Xem trong hội thoại" — opens the chat surface for this tab (FE-34). */
  onViewInConversation: () => void;
}): QuizToastController {
  const { shadow, onViewInConversation } = options;
  const doc = shadow.ownerDocument;
  const container = doc.createElement("div");
  container.style.display = "none";
  shadow.appendChild(container);
  const root: Root = createRoot(container);
  let visible = false;

  const unmount = (): void => {
    root.unmount();
    container.remove();
    visible = false;
  };

  const render = (state: QuizToastState | null): void => {
    if (!visible) {
      container.style.display = "block";
      visible = true;
    }
    root.render(
      <StrictMode>
        {state ? (
          <QuizToast
            state={state}
            onClose={() => unmount()}
            onViewInConversation={() => {
              unmount();
              onViewInConversation();
            }}
          />
        ) : null}
      </StrictMode>,
    );
  };

  return {
    show: (state) => render(state),
    dismiss: () => {
      if (visible) unmount();
    },
    isOpen: () => visible,
  };
}
