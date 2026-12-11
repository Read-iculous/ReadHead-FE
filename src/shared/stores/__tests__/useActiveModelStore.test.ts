/**
 * useActiveModelStore — the model the NEXT prompt uses (FE-11), plus the
 * FE-18 mirror: `adoptServerDefault` seeds the BE's `default_provider` /
 * `default_model` UNLESS the reader explicitly picked a model themselves
 * (persisted from an earlier session or chosen this session).
 *
 * Real-stack E2E 2026-12-10 (bug #7→#8, panel UPSTREAM_AI_ERROR): a fresh
 * profile with a seeded `default_model` outside the static catalog used to
 * send the old hardcoded `gemini-1.5-flash` fallback, which the provider
 * rejected. The fallback now ships as `gemini-3.5-flash-lite` (model
 * refresh 2026-12: Gemini 1.x/2.x are no longer granted to new accounts).
 */
import { beforeEach, describe, expect, it } from "vitest";
import { getStorageAdapter, STORAGE_KEYS } from "@/shared/services/storageAdapter";
import { useActiveModelStore } from "@/shared/stores/useActiveModelStore";

describe("useActiveModelStore.adoptServerDefault (FE-18 mirror)", () => {
  beforeEach(() => {
    void getStorageAdapter(); // adapter materialized lazily
    void getStorageAdapter().remove(STORAGE_KEYS.activeModel);
    useActiveModelStore.setState({ provider: "gemini", model: "gemini-3.5-flash-lite" });
  });

  it("adopts the BE default when the reader never picked a model", async () => {
    await useActiveModelStore
      .getState()
      .adoptServerDefault("gemini", "gemini-3.1-flash-lite-preview");
    expect(useActiveModelStore.getState().provider).toBe("gemini");
    expect(useActiveModelStore.getState().model).toBe("gemini-3.1-flash-lite-preview");
  });

  it("keeps the persisted explicit choice over the server default", async () => {
    await getStorageAdapter().set(STORAGE_KEYS.activeModel, {
      provider: "openai",
      model: "gpt-4o-mini",
    });
    await useActiveModelStore.getState().adoptServerDefault("gemini", "gemini-3.1-flash-lite-preview");
    // The adopt is a no-op: the persisted choice (loaded by hydrate at boot)
    // wins, so the store keeps its current baseline untouched.
    expect(useActiveModelStore.getState().provider).toBe("gemini");
    expect(useActiveModelStore.getState().model).toBe("gemini-3.5-flash-lite");
  });

  it("never clobbers an explicit in-session choice (setModel wins)", async () => {
    useActiveModelStore.getState().setModel("claude", "claude-3-5-sonnet");
    await useActiveModelStore.getState().adoptServerDefault("gemini", "gemini-3.1-flash-lite-preview");
    expect(useActiveModelStore.getState().provider).toBe("claude");
    expect(useActiveModelStore.getState().model).toBe("claude-3-5-sonnet");
  });

  it("ignores incomplete server records (null provider/model)", async () => {
    await useActiveModelStore.getState().adoptServerDefault(null, null);
    expect(useActiveModelStore.getState().model).toBe("gemini-3.5-flash-lite");
  });
});
