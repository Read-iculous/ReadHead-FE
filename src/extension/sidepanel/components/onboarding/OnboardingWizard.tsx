/**
 * FE-25 First-Run Onboarding Wizard (Spec v2 re-implement).
 *
 * 4 steps (FE-37 re-introduces the Auth step as a Web Portal deep-link):
 *   0. auth     — deep-link Web Portal `/login`; token handoff from the
 *                 portal (Spec v2 §5/§2.6) auto-advances once verified
 *   1. profile  — named profile via `POST /profiles` (create or restore by
 *                 Recovery ID) + optional server address
 *   2. recovery — Recovery ID display + save confirmation
 *   3. done     — summary + "Bắt đầu đọc" (writes `onboarding_completed`)
 *
 * JWT handoff (owner decision 2026-12-13): a verified portal handoff means
 * the account ALREADY exists — the identity is mirrored from the verified
 * user id and steps 1–2 (dev-User-ID contract, `POST /profiles` is
 * unregistered in JWT mode) are skipped: auth → done. Steps 1–2 stay
 * reachable only via a persisted dev-mode state.
 *
 * Contract (`development/shared-backend-and-onboarding.md`):
 *  - Every transition persists `{ step, onboarding_completed, draft }` to
 *    `chrome.storage.local` (MV3 worker termination safety) — reopening the
 *    panel mid-wizard resumes at the saved step with inputs intact.
 *  - `onboarding_completed` is LOCAL-ONLY — never synced.
 *  - There is no escape hatch: the wizard cannot be dismissed without
 *    completing setup (no guest mode).
 */
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { useNetworkStore } from "@/shared/stores/useNetworkStore";
import { useAuthStore } from "@/shared/stores/useAuthStore";
import {
  clearOnboardingDraft,
  markOnboardingCompleted,
  readOnboardingState,
  saveOnboardingState,
  type OnboardingDraft,
  type OnboardingState,
  type OnboardingStep,
} from "@/shared/services/onboardingState";
import { hasSession, refreshAccessToken, verifySession } from "@/shared/services/extensionTokenStore";
import { isExtension } from "@/shared/services/config";
import { onExtensionMessage } from "@/extension/background/messageBus";
import {
  AuthStep,
  DoneStep,
  ProfileStep,
  RecoveryStep,
} from "./OnboardingWizardSteps";

const STEPS: Array<{ key: OnboardingStep; label: string }> = [
  { key: "auth", label: "Đăng nhập" },
  { key: "profile", label: "Hồ sơ" },
  { key: "recovery", label: "Mã khôi phục" },
  { key: "done", label: "Hoàn tất" },
];

export interface OnboardingWizardProps {
  /** Fired after `onboarding_completed` is written — the host swaps views. */
  onComplete: () => void;
}

/** Pure transition helper — exported for the reducer-style AC tests. */
export function nextStep(step: OnboardingStep): OnboardingStep {
  if (step === "auth") return "done"; // JWT handoff skips the dev-User-ID steps
  if (step === "profile") return "recovery";
  if (step === "recovery") return "done";
  return "done";
}

/**
 * Mirror the JWT handoff into the identity store — every surface gate keys
 * on `isAuthenticated`. A live handoff carries the verified user id; the
 * resume/heal path re-resolves it via `POST /auth/refresh` + verify.
 *
 * BUG (owner validation 2026-12-13): the early `isAuthenticated` return let
 * a STALE mirrored identity (an earlier account — the owner validated with
 * throwaway test users) shadow a FRESH handoff. The extension kept sending
 * `X-User-ID` of the OLD user, so `GET /api-keys` came back empty ("Chưa có
 * key nào") even though the real account owned an active Gemini key. A live
 * handoff user id is server truth and ALWAYS wins over the local mirror.
 */
export async function ensureJwtIdentity(userId?: string | null): Promise<boolean> {
  if (userId && userId !== useAuthStore.getState().identity?.userId) {
    try {
      await useAuthStore.getState().setIdentity({ userId });
      return true;
    } catch {
      return false;
    }
  }
  if (useAuthStore.getState().isAuthenticated) return true;
  try {
    const id = userId ?? (await verifySession(await refreshAccessToken())).id;
    await useAuthStore.getState().setIdentity({ userId: id });
    return true;
  } catch {
    return false;
  }
}

/** Inline alert copy when the identity mirror cannot be restored on finish. */
const FINISH_BLOCKED_COPY =
  "Không khôi phục được phiên đăng nhập — kiểm tra máy chủ ReadHead đang chạy rồi bấm lại. Nếu vẫn lỗi: bấm \"Đăng nhập lại qua Web Portal\" để nhận phiên mới.";

export function OnboardingWizard({ onComplete }: OnboardingWizardProps): ReactNode {
  const [state, setState] = useState<OnboardingState | null>(null);
  const [finishBlocked, setFinishBlocked] = useState(false);
  const online = useNetworkStore((state) => state.online);
  const user = useAuthStore((state) => state.user);
  const identity = useAuthStore((state) => state.identity);

  const applyTransition = useCallback(
    async (patch: { step?: OnboardingStep; draft?: OnboardingDraft }) => {
      const next = await saveOnboardingState(patch);
      setState(next);
      return next;
    },
    [],
  );

  /**
   * FE-37 handoff verified (owner decision 2026-12-13): the JWT session
   * lives in the extension token store (`api()` sends Bearer — ADR-01 dual
   * delivery). Mirror the verified user id into the identity store so the
   * auth gate (`isAuthenticated`) holds, then SKIP the dev-User-ID
   * profile/recovery steps — `POST /profiles` is unregistered in JWT mode,
   * so that step would dead-end the wizard (404, no skip hatch).
   * Live path carries the payload's `user_id`; the resume path (panel was
   * closed during handoff) re-resolves it via refresh + verify.
   */
  const handleHandoffComplete = useCallback(
    async (userId: string | null) => {
      await ensureJwtIdentity(userId);
      await applyTransition({ step: "done" });
      void useAuthStore.getState().refreshUser().catch(() => undefined);
    },
    [applyTransition],
  );

  const handleConnected = useCallback(async () => {
    await applyTransition({ step: "recovery" });
    // Server truth for the recovery display (full_name) — degrade silently.
    void useAuthStore.getState().refreshUser().catch(() => undefined);
  }, [applyTransition]);

  // Resume: read the persisted state once on mount — the wizard reopens at
  // the saved step with the draft (inputs + profile_id) intact. A persisted
  // dev-User-ID step (profile/recovery) with an existing JWT session heals
  // forward — the wizard sat there when the handoff completed mid-flight.
  useEffect(() => {
    let cancelled = false;
    void readOnboardingState().then(async (loaded) => {
      if (cancelled) return;
      setState(loaded);
      if (
        (loaded.step === "profile" || loaded.step === "recovery") &&
        (await hasSession())
      ) {
        void handleHandoffComplete(null);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [applyTransition, handleHandoffComplete]);

  const handleFinish = useCallback(async () => {
    // Retry the identity mirror BEFORE completing: if the heal failed earlier
    // (BE briefly unreachable / rotated refresh), leaving without it would
    // make the auth gate re-render this wizard right after onComplete — the
    // "Bắt đầu đọc" button would look dead. Surface the failure inline.
    if (!(await ensureJwtIdentity(null))) {
      setFinishBlocked(true);
      return;
    }
    // The ONLY place `onboarding_completed: true` is ever written.
    await markOnboardingCompleted();
    await clearOnboardingDraft();
    onComplete();
  }, [onComplete]);

  const handleReconnect = useCallback(async () => {
    // Dead session on Done (rotated refresh / revoked session): go back to
    // the auth step so the portal hands over a FRESH token pair — the
    // AuthStep listener then re-advances to Done with a mirrored identity.
    setFinishBlocked(false);
    await applyTransition({ step: "auth" });
  }, [applyTransition]);

  // A FRESH handoff heard while ALREADY sitting on Done (the user pressed
  // "Kết nối với extension" on the portal again after a dead session) heals
  // the identity mirror in place — "Bắt đầu đọc" then works without leaving
  // the Done step. Mutually exclusive with AuthStep's listener (auth step).
  // No isAuthenticated guard: a handoff must also RE-MIRROR when the panel
  // holds a stale identity of a previous account (ensureJwtIdentity itself
  // no-ops for a same-user handoff).
  useEffect(() => {
    if (state?.step !== "done") return undefined;
    if (!isExtension()) return undefined;
    return onExtensionMessage((message) => {
      if (message.type === "AUTH_HANDOFF_COMPLETED") {
        const payload = message as { user_id?: unknown };
        void ensureJwtIdentity(typeof payload.user_id === "string" ? payload.user_id : null);
      }
    });
  }, [state?.step]);

  if (!state) {
    // One-frame resume read — a bare skeleton, never the profile form flash.
    return (
      <main
        data-rh-onboarding=""
        className="flex min-h-screen items-center justify-center bg-background"
        aria-busy="true"
      >
        <div className="h-8 w-8 animate-spin rounded-full border-2 border-primary border-t-transparent" />
      </main>
    );
  }

  const activeIndex = Math.max(
    0,
    STEPS.findIndex((entry) => entry.key === state.step),
  );

  return (
    <main
      data-rh-onboarding=""
      className="flex min-h-screen flex-col items-center justify-center bg-background px-6 py-8"
    >
      <div className="w-full max-w-sm">
        <p className="text-center text-[11px] font-bold tracking-widest text-primary">
          READHEAD
        </p>

        {/* Progress indicator */}
        <ol
          className="mt-4 flex items-center justify-center gap-1.5"
          aria-label="Tiến trình thiết lập"
          data-rh-onboarding-stepper=""
        >
          {STEPS.map((entry, index) => (
            <li key={entry.key} className="flex items-center gap-1.5">
              <span
                aria-current={index === activeIndex ? "step" : undefined}
                className={`h-1.5 w-10 rounded-full transition ${
                  index <= activeIndex ? "bg-primary" : "bg-muted"
                }`}
                title={entry.label}
              />
            </li>
          ))}
        </ol>

        <div className="mt-6 rounded-lg border border-border bg-card p-5 shadow-sm">
          {state.step === "auth" ? (
            <AuthStep onHandoffComplete={(userId) => void handleHandoffComplete(userId)} />
          ) : state.step === "profile" ? (
            <ProfileStep
              draft={state.draft}
              online={online}
              onDraftChange={(draft) => {
                // Draft persistence is fire-and-forget: MV3 can kill the
                // worker at any moment — save, then mirror into React state.
                void applyTransition({ draft });
              }}
              onConnected={() => void handleConnected()}
            />
          ) : state.step === "recovery" ? (
            <RecoveryStep
              recoveryId={identity?.userId ?? ""}
              serverAddress={state.draft.serverAddress ?? "Máy chủ mặc định"}
              onNext={() => void applyTransition({ step: "done" })}
            />
          ) : (
            <DoneStep
              fullName={user?.full_name ?? state.draft.fullName ?? null}
              error={finishBlocked ? FINISH_BLOCKED_COPY : null}
              onReconnect={() => void handleReconnect()}
              onFinish={() => void handleFinish()}
            />
          )}
        </div>
      </div>
    </main>
  );
}
