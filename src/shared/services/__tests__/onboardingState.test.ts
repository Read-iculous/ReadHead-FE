/**
 * FE-25 onboarding state persistence (unit).
 *
 * Contract: every step transition persists `{ step, onboarding_completed,
 * draft }`; `onboarding_completed` is local-only (never in sync payloads —
 * asserted by key namespace, the sync client only reads `readhead_sync_*`);
 * the draft (profile_id) survives reads; completion is idempotent; reset
 * clears everything.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  ONBOARDING_DEFAULT,
  clearOnboardingDraft,
  markOnboardingCompleted,
  readOnboardingState,
  resetOnboardingState,
  saveOnboardingState,
} from "@/shared/services/onboardingState";
import { STORAGE_KEYS } from "@/shared/services/storageAdapter";

const KEY = STORAGE_KEYS.onboarding;

beforeEach(() => {
  localStorage.removeItem(KEY);
  localStorage.removeItem(STORAGE_KEYS.auth);
});

afterEach(() => {
  localStorage.removeItem(KEY);
  localStorage.removeItem(STORAGE_KEYS.auth);
});

describe("onboardingState (FE-25)", () => {
  it("returns the default (profile step, not completed) when nothing is stored", async () => {
    const state = await readOnboardingState();
    expect(state).toEqual(ONBOARDING_DEFAULT);
  });

  it("persists a step transition and reads it back (MV3 worker-death safety)", async () => {
    await saveOnboardingState({ step: "recovery" });
    expect(await readOnboardingState()).toMatchObject({ step: "recovery", onboarding_completed: false });
    // The raw storage key matches the normalized DevTools-visible scheme.
    expect(JSON.parse(localStorage.getItem(KEY) ?? "{}")).toMatchObject({ step: "recovery" });
  });

  it("keeps the draft across saves (profile_id reuse across retries)", async () => {
    await saveOnboardingState({ draft: { profileId: "abc", fullName: "Minh" } });
    await saveOnboardingState({ step: "recovery" });
    const state = await readOnboardingState();
    expect(state.draft).toEqual({ profileId: "abc", fullName: "Minh" });
  });

  it("markOnboardingCompleted sets the flag and drops into done", async () => {
    await markOnboardingCompleted();
    const state = await readOnboardingState();
    expect(state.onboarding_completed).toBe(true);
    expect(state.step).toBe("done");
    // Idempotent — a second call never corrupts state.
    await markOnboardingCompleted();
    expect((await readOnboardingState()).onboarding_completed).toBe(true);
  });

  it("clearOnboardingDraft empties only the draft", async () => {
    await saveOnboardingState({ step: "done", draft: { profileId: "abc" } });
    await clearOnboardingDraft();
    const state = await readOnboardingState();
    expect(state.draft).toEqual({});
    expect(state.step).toBe("done");
  });

  it("resetOnboardingState removes the record entirely", async () => {
    await markOnboardingCompleted();
    await resetOnboardingState();
    expect(localStorage.getItem(KEY)).toBeNull();
    expect(await readOnboardingState()).toEqual(ONBOARDING_DEFAULT);
  });

  it("tolerates a corrupted stored record (falls back to defaults)", async () => {
    localStorage.setItem(KEY, "{not-json");
    const state = await readOnboardingState();
    // FE-37: the wizard now starts at the auth (Web Portal handoff) step.
    expect(state.step).toBe("auth");
    expect(state.onboarding_completed).toBe(false);
  });
});
