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
  if (step === "auth") return "profile";
  if (step === "profile") return "recovery";
  if (step === "recovery") return "done";
  return "done";
}

export function OnboardingWizard({ onComplete }: OnboardingWizardProps): ReactNode {
  const [state, setState] = useState<OnboardingState | null>(null);
  const online = useNetworkStore((state) => state.online);
  const user = useAuthStore((state) => state.user);
  const identity = useAuthStore((state) => state.identity);

  // Resume: read the persisted state once on mount — the wizard reopens at
  // the saved step with the draft (inputs + profile_id) intact.
  useEffect(() => {
    let cancelled = false;
    void readOnboardingState().then((loaded) => {
      if (!cancelled) setState(loaded);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const applyTransition = useCallback(
    async (patch: { step?: OnboardingStep; draft?: OnboardingDraft }) => {
      const next = await saveOnboardingState(patch);
      setState(next);
      return next;
    },
    [],
  );

  const handleConnected = useCallback(async () => {
    await applyTransition({ step: "recovery" });
    // Server truth for the recovery display (full_name) — degrade silently.
    void useAuthStore.getState().refreshUser().catch(() => undefined);
  }, [applyTransition]);

  const handleFinish = useCallback(async () => {
    // The ONLY place `onboarding_completed: true` is ever written.
    await markOnboardingCompleted();
    await clearOnboardingDraft();
    onComplete();
  }, [onComplete]);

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
            <AuthStep onHandoffComplete={() => void applyTransition({ step: "profile" })} />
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
              onFinish={() => void handleFinish()}
            />
          )}
        </div>
      </div>
    </main>
  );
}
