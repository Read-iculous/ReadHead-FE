/**
 * Quiz generation for CONTENT-SCRIPT triggers (FE-36, Spec v2 §4.4):
 * the selection quick action ("Quiz" chip) and the dwell auto-gen.
 *
 * The panel keeps its own full flow (useQuizStore + QuizCard, FE-13); this
 * wrapper duplicates only the wire discipline, mapped to an EXPLICIT outcome
 * union so content callers never try/catch:
 *  - local sensitive pre-flight first (FE-16, fail-closed D3 — page text and
 *    selections are outbound text; a hit blocks BEFORE the network call and
 *    surfaces the strong-warning modal through the shared preflight store)
 *  - `POST /quiz/generate` (`page_text` capped at 102,400 bytes per contract)
 *  - BE error codes → explicit kinds (sensitive / domain / unrepresentative /
 *    rate-limit / generic; offline → "offline")
 *
 * The CALLER owns the ≥20-word gate (BE rejects shorter with 422; the Quiz
 * chip is disabled with a hint below 20 words per the acceptance) and the
 * quiz rendering (QuizToast) + chat-flow recording (chatTurnRecorder).
 */
import { ApiError, api } from "@/shared/services/apiClient";
import {
  getStorageAdapter,
  STORAGE_KEYS,
} from "@/shared/services/storageAdapter";
import {
  CHECK_SENSITIVE_MAX_CHARS,
  redactedPreviewFor,
} from "@/shared/services/preflight";
import { inspectSensitiveText } from "@/shared/services/sensitiveDataInspector";
import { usePreflightStore } from "@/shared/stores/usePreflightStore";
import type { Provider } from "@/shared/types/api";
import type { QuizGenerateResponse, QuizQuestion } from "@/shared/types/quiz";

export type QuizGenerationOutcome =
  | { ok: true; quizId: string; questions: QuizQuestion[] }
  | { ok: false; kind: "too-short"; minWords: number }
  | { ok: false; kind: "sensitive" } // strong-warning modal opened (shared preflight store)
  | { ok: false; kind: "domain"; detail: string }
  | { ok: false; kind: "unrepresentative"; detail: string }
  | { ok: false; kind: "rate-limited"; retryAfterSeconds: number | null }
  | { ok: false; kind: "offline" }
  | { ok: false; kind: "generic"; detail: string };

export interface QuizGenerationInput {
  pageUrl: string;
  pageTitle: string | null;
  pageText: string;
  /** Word count gate (BE min 20; the caller decides which gate applies). */
  minWords: number;
  /** Sensitive-block override for THIS request only (Feature-H confirm). */
  bypassProtection?: boolean;
  /**
   * F-MODEL-2: explicit provider/model override. When absent, the PERSISTED
   * panel ModelSelector choice (`readhead_active_model` — the same key the
   * side panel writes on every switch) rides along, so the selection-quiz,
   * dwell auto-gen and end-of-article chip all follow the model the user
   * picked, exactly like panel chat turns. No persisted pick → BE falls
   * back to the account default.
   */
  modelSelection?: { provider: Provider; model: string };
}

/**
 * Resolve the per-request provider/model override: an explicit input wins;
 * otherwise the persisted panel selection. Storage hiccups degrade to the
 * account default (undefined) — quiz generation must never block on this.
 *
 * Exported for the dwell/proactive path too (content/index.ts) — same
 * contract: the persisted Side Panel pick travels with the request.
 */
export async function resolveModelSelection(
  explicit?: { provider: Provider; model: string },
): Promise<{ provider: Provider; model: string } | undefined> {
  if (explicit) return explicit;
  try {
    const persisted = await getStorageAdapter().get<{
      provider: Provider;
      model: string;
    }>(STORAGE_KEYS.activeModel);
    if (persisted?.provider && persisted?.model) return persisted;
  } catch {
    // Cache hiccup → account default path (provider/model stay undefined).
  }
  return undefined;
}

export async function generateQuiz(input: QuizGenerationInput): Promise<QuizGenerationOutcome> {
  const words = input.pageText.trim().split(/\s+/).filter(Boolean).length;
  if (words < input.minWords) {
    return { ok: false, kind: "too-short", minWords: input.minWords };
  }
  if (!navigator.onLine) return { ok: false, kind: "offline" };

  // FE-16 client pre-flight layer 1 (fail-closed): a hit opens the strong
  // warning modal (shared store) — the same UX as the panel's quiz flow.
  if (!input.bypassProtection) {
    const local = inspectSensitiveText(input.pageText.slice(0, 102_400));
    if (local.is_sensitive) {
      const redactedPreview = await redactedPreviewFor(
        input.pageText.slice(0, CHECK_SENSITIVE_MAX_CHARS),
      );
      usePreflightStore.getState().setBlock({
        kind: "sensitive",
        source: "quiz",
        redactedPreview,
        matches: local.matches,
        editable: false,
        editRange: null,
        retry: () => {
          void generateQuiz({ ...input, bypassProtection: true });
        },
      });
      return { ok: false, kind: "sensitive" };
    }
  }

  try {
    const modelSelection = await resolveModelSelection(input.modelSelection);
    const response = await api<QuizGenerateResponse>("/quiz/generate", {
      method: "POST",
      json: {
        page_url: input.pageUrl,
        page_text: input.pageText.slice(0, 102_400),
        page_title: input.pageTitle ?? undefined,
        bypass_protection: input.bypassProtection,
        // F-MODEL-2: the persisted panel ModelSelector choice (or an
        // explicit caller override) — absent → BE account default.
        provider: modelSelection?.provider,
        model: modelSelection?.model,
      },
    });
    return {
      ok: true,
      quizId: response.quiz_id,
      questions: Array.isArray(response.questions) ? response.questions : [],
    };
  } catch (error) {
    if (error instanceof ApiError) {
      switch (error.body?.code) {
        case "SENSITIVE_DATA_DETECTED": {
          // BE caught what the local scan missed → the same strong-warning
          // modal; resending stays manual (never auto-submit).
          const redactedPreview = await redactedPreviewFor(
            input.pageText.slice(0, CHECK_SENSITIVE_MAX_CHARS),
          );
          usePreflightStore.getState().setBlock({
            kind: "sensitive",
            source: "quiz",
            redactedPreview,
            matches: [],
            editable: false,
            editRange: null,
            retry: () => {
              void generateQuiz({ ...input, bypassProtection: true });
            },
          });
          return { ok: false, kind: "sensitive" };
        }
        case "DOMAIN_BLOCKED_BY_PRIVACY":
          return { ok: false, kind: "domain", detail: error.body.detail };
        case "UNREPRESENTATIVE_SOURCE":
          return { ok: false, kind: "unrepresentative", detail: error.body.detail };
        case "RATE_LIMIT_EXCEEDED":
          return {
            ok: false,
            kind: "rate-limited",
            retryAfterSeconds: parseRetryAfter(error),
          };
        default:
          return { ok: false, kind: "generic", detail: error.body?.detail ?? error.message };
      }
    }
    return { ok: false, kind: "offline" };
  }
}

function parseRetryAfter(error: ApiError): number | null {
  const raw = error.body && typeof error.body === "object" ? (error.body as { retry_after?: unknown }).retry_after : null;
  return typeof raw === "number" ? raw : null;
}
