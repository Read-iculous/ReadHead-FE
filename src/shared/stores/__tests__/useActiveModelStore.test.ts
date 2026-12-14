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
    void getStorageAdapter().remove(STORAGE_KEYS.serverDefaultModel);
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

  it("ignores incomplete server records (null provider/model)", async () => {
    await useActiveModelStore.getState().adoptServerDefault(null, null);
    expect(useActiveModelStore.getState().model).toBe("gemini-3.5-flash-lite");
  });
});

/**
 * F-MODEL-1 (owner report 14/12): the model typed on a BYOK key mirrors into
 * `settings.default_model`, but a persisted pick that merely echoed the OLD
 * default (or the factory initial) pinned the panel to `gemini-3.5-flash-lite`
 * forever — display AND calls (the payload model wins over the BE default).
 * The mirror now force-adopts a CHANGED server default unless the pick is a
 * genuine, differentiated choice. NOTE: these tests must run BEFORE any
 * `setModel` call in this file — `explicitThisSession` is module-level.
 */
describe("useActiveModelStore.adoptServerDefault change-detection (F-MODEL-1)", () => {
  beforeEach(() => {
    void getStorageAdapter().remove(STORAGE_KEYS.activeModel);
    void getStorageAdapter().remove(STORAGE_KEYS.serverDefaultModel);
    useActiveModelStore.setState({ provider: "gemini", model: "gemini-3.5-flash-lite" });
  });

  it("force-adopts a changed default when the pick echoes the factory initial, and persists it", async () => {
    // Stuck state from the owner report: an old pick of the factory model.
    await getStorageAdapter().set(STORAGE_KEYS.activeModel, {
      provider: "gemini",
      model: "gemini-3.5-flash-lite",
    });
    await useActiveModelStore
      .getState()
      .adoptServerDefault("gemini", "gemini-3.1-flash-lite-preview");
    expect(useActiveModelStore.getState().model).toBe("gemini-3.1-flash-lite-preview");
    // Persisted too — a later hydrate() cannot restore the stale pick.
    await expect(
      getStorageAdapter().get<{ provider: string; model: string }>(STORAGE_KEYS.activeModel),
    ).resolves.toMatchObject({ model: "gemini-3.1-flash-lite-preview" });
  });

  it("force-adopts when the pick echoes the PREVIOUS server default", async () => {
    // Mirror 3.5 once (records the server default), then a "pick" of 3.5…
    await useActiveModelStore.getState().adoptServerDefault("gemini", "gemini-3.5-flash-lite");
    await getStorageAdapter().set(STORAGE_KEYS.activeModel, {
      provider: "gemini",
      model: "gemini-3.5-flash-lite",
    });
    // …and the default CHANGES to the key's model → adopt, no stale pin.
    await useActiveModelStore
      .getState()
      .adoptServerDefault("gemini", "gemini-3.1-flash-lite-preview");
    expect(useActiveModelStore.getState().model).toBe("gemini-3.1-flash-lite-preview");
  });

  it("keeps a genuine pick that differs from every known default", async () => {
    await useActiveModelStore.getState().adoptServerDefault("gemini", "gemini-3.5-flash-lite");
    await getStorageAdapter().set(STORAGE_KEYS.activeModel, {
      provider: "openai",
      model: "gpt-4o-mini",
    });
    useActiveModelStore.setState({ provider: "openai", model: "gpt-4o-mini" });
    await useActiveModelStore
      .getState()
      .adoptServerDefault("gemini", "gemini-3.1-flash-lite-preview");
    expect(useActiveModelStore.getState().provider).toBe("openai");
    expect(useActiveModelStore.getState().model).toBe("gpt-4o-mini");
  });

  it("never clobbers an explicit in-session choice (setModel wins)", async () => {
    useActiveModelStore.getState().setModel("claude", "claude-3-5-sonnet");
    await useActiveModelStore.getState().adoptServerDefault("gemini", "gemini-3.1-flash-lite-preview");
    expect(useActiveModelStore.getState().provider).toBe("claude");
    expect(useActiveModelStore.getState().model).toBe("claude-3-5-sonnet");
  });
});
