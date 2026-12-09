/**
 * FE-25 first-run onboarding state — local-only wizard progress.
 *
 * Spec v2 re-implement (matrix): onboarding = AUTH (deep-link Web Portal
 * `/login` + token handoff, FE-37 — Spec v2 §5 owner decision) then a NAMED
 * PROFILE via `POST /profiles` (see
 * `development/shared-backend-and-onboarding.md`):
 *   device switch (popup, exists) → auth (Web Portal handoff) → named
 *   profile (full_name + server address) → Recovery ID display → done.
 * The legacy in-extension Auth form / mandatory-BYOK steps stay superseded
 * (BYOK lives on the Web Portal, Spec v2 §C).
 *
 * Every step transition persists `{ step, onboarding_completed, draft }` to
 * `chrome.storage.local` (MV3 workers die after ~30s — no in-memory-only
 * state). The draft carries the client-generated `profile_id` so a network
 * retry REUSES the same UUID (contract: same ID+name returns the existing
 * profile instead of creating a duplicate — the client never auto-retries
 * the POST itself). `onboarding_completed` NEVER leaves this store: it is
 * not part of any `/sync` payload, and installing on a second device
 * re-runs the (fast-path) wizard locally.
 */
import { getStorageAdapter, STORAGE_KEYS } from "./storageAdapter";

export type OnboardingStep = "auth" | "profile" | "recovery" | "done";

export interface OnboardingDraft {
  /**
   * UUID v4 generated ONCE at the profile step and reused across retries
   * until the POST succeeds. Optional — the server mints one when absent.
   */
  profileId?: string;
  fullName?: string;
  /** Raw (unvalidated) server address typed by the user. */
  serverAddress?: string;
  /** "create" (Người dùng mới) or "restore" (Đã có hồ sơ). */
  mode?: "create" | "restore";
}

export interface OnboardingState {
  step: OnboardingStep;
  onboarding_completed: boolean;
  draft: OnboardingDraft;
}

export const ONBOARDING_DEFAULT: OnboardingState = {
  step: "auth",
  onboarding_completed: false,
  draft: {},
};

export async function readOnboardingState(): Promise<OnboardingState> {
  const adapter = getStorageAdapter();
  const stored = await adapter.get<Partial<OnboardingState>>(STORAGE_KEYS.onboarding);
  if (!stored) return { ...ONBOARDING_DEFAULT, draft: {} };
  return {
    step: stored.step ?? "auth",
    onboarding_completed: stored.onboarding_completed === true,
    draft: stored.draft ?? {},
  };
}

/** Persist a transition (or draft update) — called after EVERY step change. */
export async function saveOnboardingState(patch: Partial<OnboardingState>): Promise<OnboardingState> {
  const current = await readOnboardingState();
  const next: OnboardingState = {
    step: patch.step ?? current.step,
    onboarding_completed: patch.onboarding_completed ?? current.onboarding_completed,
    draft: patch.draft !== undefined ? patch.draft : current.draft,
  };
  await getStorageAdapter().set(STORAGE_KEYS.onboarding, next);
  return next;
}

/** Fast-path: an existing identity auto-completes the wizard (AC). */
export async function markOnboardingCompleted(): Promise<void> {
  await saveOnboardingState({
    onboarding_completed: true,
    step: "done",
    draft: {},
  });
}

/** Post-completion cleanup: the draft (incl. profile_id) is no longer needed. */
export async function clearOnboardingDraft(): Promise<void> {
  await saveOnboardingState({ draft: {} });
}

/**
 * Full local reset (used by tests and by "start over" when the user wants to
 * re-run setup). Deliberately does NOT touch the identity — logout/purge owns
 * that lifecycle.
 */
export async function resetOnboardingState(): Promise<void> {
  await getStorageAdapter().remove(STORAGE_KEYS.onboarding);
}
