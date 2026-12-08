import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createChromeStorageAdapter,
  createWebStorageAdapter,
  evictArticleCaches,
  getStorageAdapter,
  setStorageAdapter,
  STORAGE_KEYS,
  withQuotaGuard,
  type KvStorage,
} from "@/shared/services/storageAdapter";
import { createLocalStorageIdentityStore, setIdentityStore } from "@/shared/services/identity";
import { useAuthStore } from "@/shared/stores/useAuthStore";
import { AuthRequiredError, useSettingsStore } from "@/shared/stores/useSettingsStore";
import { useTabContextStore } from "@/shared/stores/useTabContextStore";
import type { Settings } from "@/shared/types/settings";

// ---------------------------------------------------------------------------
// Fixtures & helpers
// ---------------------------------------------------------------------------

const USER_ID = "44444444-4444-4444-8444-444444444444";

const SETTINGS_FIXTURE: Settings = {
  id: "s-1",
  default_provider: "openai",
  default_model: "gpt-4o-mini",
  target_language: "vi",
  ui_language: "vi",
  explanation_level: "standard",
  accessibility_profile: {
    dyslexia_font: false,
    font_size_delta: 0,
    line_spacing: 1,
    bionic_reading: false,
    high_contrast: false,
  },
  proactive_assistance_enabled: true,
  proactive_sensitivity: "medium",
  data_protection_mode: false,
  privacy_mode_enabled: false,
  personalization_consent: true,
  persona: "general",
  dwell_tracking_enabled: true,
  auto_quiz_enabled: false,
  gaze_assist_enabled: false,
  blacklisted_domains: [],
  version: 3,
  updated_at: "2026-12-07T00:00:00Z",
};

const okEnvelope = (data: unknown) =>
  new Response(JSON.stringify({ data, message: null }), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });

/** Callback-style mock of chrome.storage.StorageArea (local). */
function mockChromeArea(initial: Record<string, unknown> = {}): {
  area: chrome.storage.StorageArea;
  getSetCalls: () => number;
  failNextSetWithQuota: () => void;
} {
  const store: Record<string, unknown> = { ...initial };
  let failSet = false;
  let setCalls = 0;
  const runtime = globalThis.chrome.runtime as { lastError?: { message: string } };
  const area = {
    get: (keys: string | string[] | null, cb: (r: Record<string, unknown>) => void) => {
      if (keys === null) cb({ ...store });
      else if (typeof keys === "string") cb(keys in store ? { [keys]: store[keys] } : {});
      else cb(Object.fromEntries(keys.filter((k) => k in store).map((k) => [k, store[k]])));
    },
    set: (items: Record<string, unknown>, cb: () => void) => {
      setCalls += 1;
      if (failSet) {
        failSet = false;
        // Chrome reports storage failures via runtime.lastError inside the
        // callback — set it before invoking, clear after (faithful mimic).
        runtime.lastError = { message: "QUOTA_BYTES quota exceeded" };
        cb();
        runtime.lastError = undefined;
        return;
      }
      Object.assign(store, items);
      cb();
    },
    remove: (keys: string | string[], cb: () => void) => {
      for (const key of [].concat(keys as never)) delete store[key as string];
      cb();
    },
    clear: (cb: () => void) => {
      for (const key of Object.keys(store)) delete store[key];
      cb();
    },
  } as unknown as chrome.storage.StorageArea;
  return {
    area,
    getSetCalls: () => setCalls,
    failNextSetWithQuota: () => {
      failSet = true;
    },
  };
}

beforeEach(() => {
  window.localStorage.clear();
  setIdentityStore(createLocalStorageIdentityStore(window.localStorage));
  setStorageAdapter(createWebStorageAdapter(window.localStorage));
});

afterEach(() => {
  vi.unstubAllGlobals();
  window.localStorage.clear();
});

// ---------------------------------------------------------------------------
// storageAdapter
// ---------------------------------------------------------------------------

describe("storageAdapter — identical behavior across backends (FE-05 AC)", () => {
  const roundtrip = (adapter: KvStorage) =>
    Promise.all([
      adapter.set("k", { a: 1, b: "😀" }),
      adapter.get<{ a: number; b: string }>("k"),
      adapter.get("missing"),
      adapter.remove("k"),
      adapter.get("k"),
    ]);

  it("web localStorage backend round-trips JSON values", async () => {
    const [, value, missing, , afterRemove] = await roundtrip(createWebStorageAdapter(window.localStorage));
    expect(value).toEqual({ a: 1, b: "😀" });
    expect(missing).toBeNull();
    expect(afterRemove).toBeNull();
  });

  it("chrome.storage.local backend round-trips structured values", async () => {
    globalThis.chrome = { runtime: {} } as unknown as typeof chrome;
    const { area } = mockChromeArea();
    const [, value, missing, , afterRemove] = await roundtrip(createChromeStorageAdapter(area));
    expect(value).toEqual({ a: 1, b: "😀" });
    expect(missing).toBeNull();
    expect(afterRemove).toBeNull();
    delete (globalThis as { chrome?: unknown }).chrome;
  });

  it("corrupted localStorage entries read as null instead of crashing", async () => {
    window.localStorage.setItem("bad", "{not json");
    const adapter = createWebStorageAdapter(window.localStorage);
    await expect(adapter.get("bad")).resolves.toBeNull();
    expect(window.localStorage.getItem("bad")).toBeNull(); // evicted
  });

  it("quota failures evict stale article caches and retry once", async () => {
    globalThis.chrome = { runtime: {} } as unknown as typeof chrome;
    const { area, failNextSetWithQuota, getSetCalls } = mockChromeArea({
      "readhead.article.1": { textContent: "old" },
      "readhead.article.2": { textContent: "older" },
      "readhead_settings": SETTINGS_FIXTURE,
    });
    const guarded = withQuotaGuard(createChromeStorageAdapter(area));

    failNextSetWithQuota();
    await guarded.set(STORAGE_KEYS.settings, SETTINGS_FIXTURE);

    const keys = await guarded.keys();
    expect(keys.filter((k) => k.startsWith(STORAGE_KEYS.articlePrefix))).toEqual([]);
    expect(keys).toContain(STORAGE_KEYS.settings);
    expect(getSetCalls()).toBe(2); // failed attempt + successful retry
    await expect(guarded.get(STORAGE_KEYS.settings)).resolves.toEqual(SETTINGS_FIXTURE);
    delete (globalThis as { chrome?: unknown }).chrome;
  });

  it("evictArticleCaches removes only article-prefixed keys", async () => {
    const adapter = createWebStorageAdapter(window.localStorage);
    await adapter.set("readhead.article.a", { x: 1 });
    await adapter.set("readhead.article.b", { x: 2 });
    await adapter.set(STORAGE_KEYS.settings, SETTINGS_FIXTURE);

    await expect(evictArticleCaches(adapter)).resolves.toBe(2);
    await expect(adapter.keys()).resolves.toEqual([STORAGE_KEYS.settings]);
  });

  it("web fallback is the default singleton outside the extension", () => {
    expect(getStorageAdapter()).toBeDefined();
  });
});

// ---------------------------------------------------------------------------
// useAuthStore
// ---------------------------------------------------------------------------

describe("useAuthStore — X-User-ID session (FE-05)", () => {
  afterEach(() => {
    useAuthStore.setState({ identity: null, user: null, isAuthenticated: false, isLoading: false });
  });

  it("bootstraps instantly from persisted storage without network", async () => {
    window.localStorage.setItem(STORAGE_KEYS.auth, JSON.stringify({ userId: USER_ID }));
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    await useAuthStore.getState().bootstrap();

    expect(useAuthStore.getState().isAuthenticated).toBe(true);
    expect(useAuthStore.getState().identity?.userId).toBe(USER_ID);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("connectProfile POSTs /profiles and persists the identity", async () => {
    const fetchMock = vi.fn().mockResolvedValue(okEnvelope({ id: USER_ID, email: "o@x.y" }));
    vi.stubGlobal("fetch", fetchMock);

    await useAuthStore.getState().connectProfile("Chủ ReadHead");

    const state = useAuthStore.getState();
    expect(state.isAuthenticated).toBe(true);
    expect(state.user?.id).toBe(USER_ID);
    await expect(getStorageAdapter().get(STORAGE_KEYS.auth)).resolves.toEqual({ userId: USER_ID });
    expect(fetchMock.mock.calls[0][0]).toContain("/api/v1/profiles");
  });

  it("logout clears persisted identity and state", async () => {
    window.localStorage.setItem(STORAGE_KEYS.auth, JSON.stringify({ userId: USER_ID }));
    await useAuthStore.getState().bootstrap();

    await useAuthStore.getState().logout();

    expect(useAuthStore.getState().isAuthenticated).toBe(false);
    await expect(getStorageAdapter().get(STORAGE_KEYS.auth)).resolves.toBeNull();
  });
});

// ---------------------------------------------------------------------------
// useSettingsStore
// ---------------------------------------------------------------------------

describe("useSettingsStore — auth gate & optimistic concurrency (FE-05)", () => {
  afterEach(() => {
    useSettingsStore.setState({ settings: null, isLoading: false, error: null });
    useAuthStore.setState({ identity: null, user: null, isAuthenticated: false, isLoading: false });
  });

  it("hydrate is a no-op without a session (no request, Auth Gate)", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    await useSettingsStore.getState().hydrate();

    expect(useSettingsStore.getState().settings).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("hydrates cache-first then revalidates from the backend", async () => {
    window.localStorage.setItem(STORAGE_KEYS.auth, JSON.stringify({ userId: USER_ID }));
    await useAuthStore.getState().bootstrap();
    const cached = { ...SETTINGS_FIXTURE, version: 1 };
    await getStorageAdapter().set(STORAGE_KEYS.settings, cached);
    const fetchMock = vi.fn().mockResolvedValue(okEnvelope(SETTINGS_FIXTURE));
    vi.stubGlobal("fetch", fetchMock);

    await useSettingsStore.getState().hydrate();

    expect(useSettingsStore.getState().settings).toEqual(SETTINGS_FIXTURE);
    await expect(getStorageAdapter().get(STORAGE_KEYS.settings)).resolves.toEqual(SETTINGS_FIXTURE);
  });

  it("update PATCHes with the current version and caches the result", async () => {
    window.localStorage.setItem(STORAGE_KEYS.auth, JSON.stringify({ userId: USER_ID }));
    await useAuthStore.getState().bootstrap();
    useSettingsStore.setState({ settings: SETTINGS_FIXTURE });
    const updated = { ...SETTINGS_FIXTURE, persona: "student" as const, version: 4 };
    const fetchMock = vi.fn().mockResolvedValue(okEnvelope(updated));
    vi.stubGlobal("fetch", fetchMock);

    await useSettingsStore.getState().update({ persona: "student" });

    expect(fetchMock.mock.calls[0][1]).toMatchObject({
      method: "PATCH",
      body: JSON.stringify({ persona: "student", version: 3 }),
    });
    expect(useSettingsStore.getState().settings).toEqual(updated);
  });

  it("update without a session throws AuthRequiredError and never fetches", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    await expect(useSettingsStore.getState().update({ persona: "student" })).rejects.toBeInstanceOf(
      AuthRequiredError,
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("on 409 SETTINGS_VERSION_CONFLICT adopts server_record and rethrows", async () => {
    window.localStorage.setItem(STORAGE_KEYS.auth, JSON.stringify({ userId: USER_ID }));
    await useAuthStore.getState().bootstrap();
    useSettingsStore.setState({ settings: SETTINGS_FIXTURE });
    const serverRecord = { ...SETTINGS_FIXTURE, version: 9, persona: "researcher" as const };
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({
            detail: "Settings changed elsewhere",
            code: "SETTINGS_VERSION_CONFLICT",
            server_record: serverRecord,
          }),
          { status: 409, headers: { "Content-Type": "application/json" } },
        ),
      ),
    );

    await expect(useSettingsStore.getState().update({ persona: "student" })).rejects.toMatchObject({
      code: "SETTINGS_VERSION_CONFLICT",
    });
    // Store adopted the server record for the next attempt.
    expect(useSettingsStore.getState().settings?.version).toBe(9);
  });
});

// ---------------------------------------------------------------------------
// useTabContextStore
// ---------------------------------------------------------------------------

describe("useTabContextStore — per-tab isolation & persistence (FE-05)", () => {
  afterEach(() => {
    useTabContextStore.setState({ ...useTabContextStore.getState(), tabId: null });
  });

  it("persists context but NEVER the draft (FE-17: unified draft-key scheme owns it)", async () => {
    useTabContextStore.getState().switchTab({
      tabId: 42,
      pageUrl: "https://example.com/a",
      pageTitle: "Bài viết",
      readingSessionId: "rs-1",
    });
    useTabContextStore.getState().setDraft("Bản nháp của tôi");
    useTabContextStore.getState().setSelection("đoạn đang chọn");

    const persisted = await getStorageAdapter().get<Record<string, unknown>>(STORAGE_KEYS.tabContext);
    // FE-17: the draft moved to `draft_<hash(page_url)>` (draftRecoveryService,
    // known-issues §8) — the tab context stores neither draft nor selection.
    expect(persisted).toMatchObject({ tabId: 42 });
    expect(persisted).not.toHaveProperty("draft");
    expect(persisted).not.toHaveProperty("selection");
  });

  it("switchTab replaces the whole context — no cross-tab leakage", () => {
    useTabContextStore.getState().switchTab({ tabId: 1, pageUrl: "https://a.com", draft: "d1" });
    useTabContextStore.getState().setArticle({ textContent: "văn bản A", extractedAt: "2026-12-07T01:00:00Z" });

    useTabContextStore.getState().switchTab({ tabId: 2, pageUrl: "https://b.com" });

    const state = useTabContextStore.getState();
    expect(state.tabId).toBe(2);
    expect(state.pageUrl).toBe("https://b.com");
    expect(state.article).toBeNull();
    expect(state.draft).toBe("");
    expect(state.readingSessionId).toBeNull();
  });

  it("hydrate restores persisted context with a cleared selection (draft stays in-memory)", async () => {
    useTabContextStore.getState().switchTab({ tabId: 7, pageUrl: "https://c.com", draft: "giữ lại" });
    await useTabContextStore.getState().hydrate();

    const state = useTabContextStore.getState();
    expect(state.tabId).toBe(7);
    // FE-17: the draft is not persisted here anymore — hydration resets it to
    // the in-memory default; the draftRecoveryService restores it per page.
    expect(state.draft).toBe("");
    expect(state.selection).toBeNull();
  });

  it("notifies selector subscribers on settings-reactive updates (AC)", () => {
    let observedDraft: string | null = null;
    const unsubscribe = useTabContextStore.subscribe((state) => {
      observedDraft = state.draft;
    });

    useTabContextStore.getState().setDraft("reactive");
    expect(observedDraft).toBe("reactive");
    unsubscribe();
  });
});
