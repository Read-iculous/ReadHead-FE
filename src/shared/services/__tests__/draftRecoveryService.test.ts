/**
 * Draft recovery service tests (FE-17) — 300ms debounced autosave under the
 * unified `draft_<hash(page_url)>` key (survives Ctrl+Shift+T), TTL 30-day
 * lazy expiry, LRU cap 50, oversized-draft capping, quota warning and purge.
 * Runs on the jsdom web adapter (localStorage); fake timers drive debounce.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  DRAFT_LRU_CAP,
  DRAFT_MAX_CHARS,
  DRAFT_QUOTA_WARN_BYTES,
  cancelPendingDraftSaves,
  deleteDraft,
  draftKeyFor,
  hashPageUrl,
  loadDraft,
  onDraftQuotaWarning,
  purgeAllDrafts,
  scheduleDraftSave,
  writeDraft,
} from "@/shared/services/draftRecoveryService";
import { STORAGE_KEYS } from "@/shared/services/storageAdapter";

const URL_A = "https://example.com/article-a";
const URL_B = "https://example.com/article-b";

beforeEach(() => {
  localStorage.clear();
  vi.useFakeTimers();
});
afterEach(() => {
  cancelPendingDraftSaves();
  vi.useRealTimers();
  localStorage.clear();
});

describe("key scheme (known-issues §8)", () => {
  it("keys derive from page_url ONLY (session id lives in the value)", () => {
    const key = draftKeyFor(URL_A);
    expect(key.startsWith(STORAGE_KEYS.draftPrefix)).toBe(true);
    expect(key).not.toContain("rs-1");
    expect(draftKeyFor(URL_A)).toBe(draftKeyFor(URL_A)); // stable across calls
    expect(hashPageUrl(URL_A)).toMatch(/^[0-9a-f]{8}$/);
  });

  it("different pages hash to different keys (no cross-page leaks)", () => {
    expect(draftKeyFor(URL_A)).not.toBe(draftKeyFor(URL_B));
  });

  it("F11-C9: fragment variants share ONE key (draft restores across anchors)", () => {
    expect(draftKeyFor("https://example.com/article-a#section")).toBe(draftKeyFor(URL_A));
    // …but the query string is still page identity (different page).
    expect(draftKeyFor("https://example.com/article-a?utm=x")).not.toBe(draftKeyFor(URL_A));
  });
});

describe("debounced autosave", () => {
  it("persists within 300ms of the last keystroke (trailing write only)", async () => {
    scheduleDraftSave(URL_A, "dòng 1", "rs-1");
    scheduleDraftSave(URL_A, "dòng 1 2", "rs-1");
    vi.advanceTimersByTime(299);
    await vi.runAllTicks();
    expect(await loadDraft(URL_A)).toMatchObject({ record: null, cleared: null }); // not yet

    scheduleDraftSave(URL_A, "dòng 1 2 3", "rs-1", 300);
    vi.advanceTimersByTime(300);
    await vi.runAllTicks();
    const result = await loadDraft(URL_A);
    expect(result.record?.draft).toBe("dòng 1 2 3");
    expect(result.record?.reading_session_id).toBe("rs-1"); // inside the value
  });

  it("writeDraft caps oversized input with the truncated flag (never silent loss)", async () => {
    const record = await writeDraft(URL_A, "x".repeat(DRAFT_MAX_CHARS + 500), "rs-1");
    expect(record.truncated).toBe(true);
    expect(record.draft).toHaveLength(DRAFT_MAX_CHARS);
  });
});

describe("restore-on-activation + deletion", () => {
  it("restores the exact draft after a 'relaunch' (fresh load)", async () => {
    await writeDraft(URL_A, "phân tích 500 từ…", "rs-1");
    const result = await loadDraft(URL_A);
    expect(result.record?.draft).toBe("phân tích 500 từ…");
  });

  it("deleteDraft clears the page's saved draft (composer consumed it)", async () => {
    await writeDraft(URL_A, "sẽ gửi", "rs-1");
    await deleteDraft(URL_A);
    await expect(loadDraft(URL_A)).resolves.toMatchObject({ record: null, cleared: null });
  });

  it("expired drafts (TTL 30d) are lazily removed and reported as cleared", async () => {
    await writeDraft(URL_A, "cũ", "rs-1");
    // Age the record beyond the TTL.
    const key = draftKeyFor(URL_A);
    const raw = JSON.parse(localStorage.getItem(key) ?? "{}");
    raw.last_used_at = Date.now() - 31 * 24 * 60 * 60 * 1000;
    localStorage.setItem(key, JSON.stringify(raw));
    await expect(loadDraft(URL_A)).resolves.toEqual({ record: null, cleared: "expired" });
    expect(localStorage.getItem(key)).toBeNull();
  });
});

describe("LRU cap 50", () => {
  it("evicts the least-recently-used drafts beyond the cap", async () => {
    for (let i = 0; i <= DRAFT_LRU_CAP; i += 1) {
      vi.advanceTimersByTime(1000); // distinct last_used_at → deterministic LRU
      await writeDraft(`https://example.com/p/${i}`, `nháp ${i}`, null);
    }
    const keys = Object.keys(localStorage).filter((key) =>
      key.startsWith(STORAGE_KEYS.draftPrefix),
    );
    expect(keys).toHaveLength(DRAFT_LRU_CAP);
    // The OLDEST (page 0) was evicted; the newest survives.
    await expect(loadDraft("https://example.com/p/0")).resolves.toMatchObject({
      record: null,
      cleared: null,
    });
    await expect(loadDraft(`https://example.com/p/${DRAFT_LRU_CAP}`)).resolves.toMatchObject({
      record: { draft: `nháp ${DRAFT_LRU_CAP}` },
      cleared: null,
    });
  });
});

describe("quota warning", () => {
  it("fires at ≈80% of the 10MB local quota", async () => {
    const listener = vi.fn();
    const unsubscribe = onDraftQuotaWarning(listener);
    // Fill localStorage past the warn threshold (web adapter quota probe).
    const blob = "q".repeat(64 * 1024);
    let written = 0;
    while (written < DRAFT_QUOTA_WARN_BYTES + 64 * 1024) {
      localStorage.setItem(`fill_${written}`, blob);
      written += blob.length * 2;
    }
    await writeDraft(URL_A, "nháp", null);
    expect(listener).toHaveBeenCalled();
    unsubscribe();
  });
});

describe("purge (FR-ACC-04)", () => {
  it("purgeAllDrafts removes every draft key and nothing else", async () => {
    await writeDraft(URL_A, "a", null);
    await writeDraft(URL_B, "b", null);
    localStorage.setItem(STORAGE_KEYS.masterEnabled, JSON.stringify(true));
    expect(await purgeAllDrafts()).toBe(2);
    expect(await loadDraft(URL_A)).toMatchObject({ record: null });
    expect(localStorage.getItem(STORAGE_KEYS.masterEnabled)).toBe(JSON.stringify(true));
  });
});
