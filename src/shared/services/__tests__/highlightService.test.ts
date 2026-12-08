/**
 * highlightService tests (FE-19) — the 404 HIGHLIGHT_NOT_FOUND tombstone
 * mapping (cross-device deletion removes the local mark immediately, never a
 * stuck popover), the 200-per-page 422 → HighlightLimitError mapping, and
 * the offline discipline: creations are NEVER queued (ADR-07) while
 * edits/deletes ARE queued as /sync/push mutations (FE-18 outbox).
 */
import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";

const apiMock = vi.fn();

vi.mock("@/shared/services/apiClient", async () => {
  const { ApiError } = await import("@/shared/services/apiClient");
  return {
    ApiError,
    api: (...args: unknown[]) => apiMock(...args),
  };
});

import { ApiError } from "@/shared/services/apiClient";
import {
  clear,
  count,
  list,
} from "@/shared/services/outboxQueue";
import {
  createHighlight,
  deleteHighlight,
  isHighlightGone,
  listHighlights,
  updateHighlight,
} from "@/shared/services/highlightService";
import { HighlightLimitError, HighlightOfflineError } from "@/shared/types/highlights";

function item(partial: Record<string, unknown> = {}) {
  return {
    id: "h1",
    page_url: "https://example.test/a",
    highlighted_text: "text",
    user_note: null,
    color: "yellow",
    version: 1,
    is_deleted: false,
    created_at: "2026-12-08T00:00:00Z",
    updated_at: "2026-12-08T00:00:00Z",
    ...partial,
  };
}

beforeEach(async () => {
  apiMock.mockReset();
  await clear();
});
afterEach(async () => {
  await clear();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("tombstone mapping (404 HIGHLIGHT_NOT_FOUND)", () => {
  it("isHighlightGone matches the cross-device deletion error", () => {
    const gone = new ApiError(404, { code: "HIGHLIGHT_NOT_FOUND", detail: "deleted" });
    const other = new ApiError(404, { code: "CONVERSATION_NOT_FOUND", detail: "x" });
    expect(isHighlightGone(gone)).toBe(true);
    expect(isHighlightGone(other)).toBe(false);
    expect(isHighlightGone(new Error("nope"))).toBe(false);
  });

  it("a delete racing a remote tombstone surfaces the 404 to the caller", async () => {
    apiMock.mockRejectedValueOnce(
      new ApiError(404, { code: "HIGHLIGHT_NOT_FOUND", detail: "deleted" }),
    );
    await expect(deleteHighlight("h1", 3)).rejects.toMatchObject({ status: 404 });
    expect(await count()).toBe(0); // online path — never queued
  });
});

describe("200-per-page limit (422 VALIDATION_ERROR)", () => {
  it("maps the page_url 422 to HighlightLimitError", async () => {
    apiMock.mockRejectedValueOnce(
      new ApiError(422, { code: "VALIDATION_ERROR", detail: "limit", field: "page_url" }),
    );
    await expect(createHighlight({ page_url: "u", highlighted_text: "t" })).rejects.toBeInstanceOf(
      HighlightLimitError,
    );
  });

  it("leaves unrelated 422s untouched", async () => {
    apiMock.mockRejectedValueOnce(
      new ApiError(422, { code: "VALIDATION_ERROR", detail: "empty", field: "highlighted_text" }),
    );
    await expect(createHighlight({ page_url: "u", highlighted_text: "" })).rejects.not.toBeInstanceOf(
      HighlightLimitError,
    );
  });
});

describe("offline discipline", () => {
  it("creation is NEVER queued offline (explicit server-confirmed action)", async () => {
    vi.stubGlobal("navigator", { ...navigator, onLine: false });
    await expect(
      createHighlight({ page_url: "u", highlighted_text: "t" }),
    ).rejects.toBeInstanceOf(HighlightOfflineError);
    expect(apiMock).not.toHaveBeenCalled();
    expect(await count()).toBe(0); // no outbox entry, no phantom highlight
  });

  it("an offline edit is queued as a sync update mutation", async () => {
    vi.stubGlobal("navigator", { ...navigator, onLine: false });
    const result = await updateHighlight("h1", { user_note: "note offline" }, 4);
    expect(result).toBeNull(); // queued, not server-confirmed
    const [queued] = await list(1);
    expect(queued).toMatchObject({
      entity_type: "highlight",
      action: "update",
      entity_id: "h1",
      base_version: 4,
    });
    expect(queued.payload).toEqual({ user_note: "note offline" });
  });

  it("an offline delete is queued as a sync tombstone", async () => {
    vi.stubGlobal("navigator", { ...navigator, onLine: false });
    const result = await deleteHighlight("h1", 6);
    expect(result).toBe(false); // queued tombstone, local removal applied
    const [queued] = await list(1);
    expect(queued).toMatchObject({ entity_type: "highlight", action: "delete", base_version: 6 });
  });
});

describe("listHighlights pagination", () => {
  it("walks all pages and drops tombstoned rows", async () => {
    apiMock
      .mockResolvedValueOnce({
        items: [item({ id: "a" }), item({ id: "b", is_deleted: true })],
        total: 3,
        total_pages: 2,
      })
      .mockResolvedValueOnce({
        items: [item({ id: "c" })],
        total: 3,
        total_pages: 2,
      });
    const result = await listHighlights("https://example.test/a");
    expect(result.items.map((row) => row.id)).toEqual(["a", "c"]);
    expect(result.total).toBe(3);
    expect(apiMock).toHaveBeenCalledTimes(2);
  });
});
