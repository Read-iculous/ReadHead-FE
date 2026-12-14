/**
 * Sync client tests (FE-18) — opaque-cursor pull paging + tombstones +
 * max-pages loop guard, 410/400 full-resync recovery (outbox preserved),
 * all-or-nothing push with 409 conflict pause + resolution paths,
 * INVALID_SYNC_MUTATION quarantine + re-push, and dirty-field deferral
 * (pull never clobbers a field under active edit). `api` is mocked.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/shared/services/apiClient", () => {
  class ApiError extends Error {
    readonly status: number;
    readonly code: string;
    readonly field: string | null;
    readonly body: { detail: string; code: string; field?: string | null; [key: string]: unknown };
    constructor(
      status: number,
      body: { detail: string; code: string; field?: string | null; [key: string]: unknown },
    ) {
      super(body.detail);
      this.status = status;
      this.code = body.code;
      this.field = body.field ?? null;
      this.body = body;
    }
  }
  return { api: vi.fn(), ApiError };
});

import { api, ApiError } from "@/shared/services/apiClient";
import { getStorageAdapter, STORAGE_KEYS } from "@/shared/services/storageAdapter";
import * as outbox from "@/shared/services/outboxQueue";
import { useSyncStatusStore } from "@/shared/stores/useSyncStatusStore";
import { useSettingsStore } from "@/shared/stores/useSettingsStore";
import {
  __resetSyncClientForTests,
  clearFieldUnderEdit,
  flushOutbox,
  getSyncCache,
  hydrateSyncCache,
  markFieldUnderEdit,
  pullChanges,
  resolveAcceptCloud,
  resolveDiscardLocal,
  resolveKeepLocal,
  resolveRecreateOnServer,
} from "@/shared/services/syncClient";
import type { SyncPullResponse, SyncRecord } from "@/shared/types/sync";

const apiMock = vi.mocked(api);

/** Typed accessor for the mocked push/pull request body. */
function lastBody(): { json: { mutations?: Array<Record<string, unknown>>; cursor?: string | null; limit?: number } } {
  const call = apiMock.mock.calls.at(-1);
  return call?.[1] as never;
}

function page(partial: Partial<SyncPullResponse>): SyncPullResponse {
  return {
    updated_conversations: [],
    updated_highlights: [],
    updated_settings: null,
    next_cursor: null,
    has_more: false,
    total_items_in_page: 0,
    ...partial,
  };
}

/** Contract §10: a pulled row IS the flat entity (no payload wrapper). */
function record(id: string, version: number, fields: Record<string, unknown>, isDeleted = false): SyncRecord {
  return { id, version, is_deleted: isDeleted, updated_at: "2026-12-08T00:00:00Z", ...fields };
}

async function storedCursor(): Promise<string | null> {
  return getStorageAdapter().get<string>(STORAGE_KEYS.syncCursor);
}

beforeEach(async () => {
  apiMock.mockReset();
  await outbox.clear();
  await getStorageAdapter().remove(STORAGE_KEYS.syncCursor);
  await getStorageAdapter().remove(STORAGE_KEYS.syncCache);
  useSyncStatusStore.getState().reset();
  __resetSyncClientForTests();
});
afterEach(async () => {
  await outbox.clear();
  vi.restoreAllMocks();
});

describe("pullChanges — opaque cursor paging", () => {
  it("echoes the stored cursor verbatim and persists next_cursor untouched", async () => {
    await getStorageAdapter().set(STORAGE_KEYS.syncCursor, "OPAQUE/v1:abc==");
    apiMock
      .mockResolvedValueOnce(
        page({ next_cursor: "OPAQUE/v2:def==", has_more: true, total_items_in_page: 2 }),
      )
      .mockResolvedValueOnce(page({ next_cursor: "OPAQUE/v3:ghi==", has_more: false }));
    await pullChanges();
    expect(apiMock.mock.calls[0][1]).toMatchObject({ json: { cursor: "OPAQUE/v1:abc==", limit: 100 } });
    expect(apiMock.mock.calls[1][1]).toMatchObject({ json: { cursor: "OPAQUE/v2:def==" } });
    await expect(storedCursor()).resolves.toBe("OPAQUE/v3:ghi==");
    expect(useSyncStatusStore.getState().lastSyncedAt).not.toBeNull();
  });

  it("applies records to the cache and removes tombstoned rows immediately", async () => {
    apiMock.mockResolvedValueOnce(
      page({
        updated_conversations: [
          record("c1", 2, { title: "Bài 1", page_url: "https://a.com" }),
          record("c0", 3, { title: "đã xóa" }, true),
        ],
        updated_highlights: [record("h1", 1, { page_url: "https://a.com", highlighted_text: "đoạn", color: "yellow" })],
        next_cursor: "c2",
      }),
    );
    await hydrateSyncCache();
    // Pre-seed a row that a tombstone must remove.
    getSyncCache().conversations["c0"] = { id: "c0", version: 1, title: "cũ", page_url: null, page_title: null, updated_at: "" };
    await pullChanges();
    const cache = getSyncCache();
    expect(cache.conversations["c1"]?.title).toBe("Bài 1");
    expect(cache.conversations["c0"]).toBeUndefined();
    expect(cache.highlights["h1"]?.highlighted_text).toBe("đoạn");
  });

  it("applies updated_settings monotonically into the settings store", async () => {
    useSettingsStore.setState({ settings: { id: "s", version: 4 } as never });
    apiMock.mockResolvedValueOnce(
      page({ updated_settings: record("s", 5, { id: "s", target_language: "en" }) }),
    );
    await pullChanges();
    expect(useSettingsStore.getState().settings?.version).toBe(5);
    expect(useSettingsStore.getState().settings?.target_language).toBe("en");
    // An OLDER server record never regresses the local version.
    apiMock.mockResolvedValueOnce(
      page({ updated_settings: record("s", 3, { id: "s", target_language: "ja" }) }),
    );
    await pullChanges();
    expect(useSettingsStore.getState().settings?.version).toBe(5);
  });

  it("stops with a warning at the max-pages cap and retains the last valid cursor", async () => {
    await getStorageAdapter().set(STORAGE_KEYS.syncCursor, "c0");
    apiMock.mockImplementation(async () => page({ next_cursor: "same-cursor", has_more: true }));
    await pullChanges();
    expect(useSyncStatusStore.getState().pagesWarning).toBe(true);
    // Misbehaving has_more never spins: bounded call count, cursor retained.
    expect(apiMock.mock.calls.length).toBeLessThanOrEqual(100);
    await expect(storedCursor()).resolves.toBe("same-cursor");
  });
});

describe("full resync on 410 CURSOR_EXPIRED / 400 INVALID_SYNC_CURSOR", () => {
  it("clears the cursor, rebuilds the staging cache and re-pushes the outbox", async () => {
    await getStorageAdapter().set(STORAGE_KEYS.syncCursor, "expired-cursor");
    await hydrateSyncCache();
    getSyncCache().conversations["stale"] = { id: "stale", version: 1, title: "stale", page_url: null, page_title: null, updated_at: "" };
    // Pending outbox work MUST be preserved.
    await outbox.enqueue({
      entity_type: "highlight",
      action: "update",
      entity_id: "h1",
      base_version: 2,
      payload: { user_note: "ghi chú offline" },
    });

    apiMock
      .mockRejectedValueOnce(new ApiError(410, { code: "CURSOR_EXPIRED", detail: "expired" }))
      .mockResolvedValueOnce(
        page({
          updated_conversations: [record("c1", 1, { title: "fresh" })],
          next_cursor: "fresh-1",
          has_more: true,
        }),
      )
      .mockResolvedValueOnce(page({ next_cursor: "fresh-2", has_more: false }))
      .mockRejectedValueOnce(new TypeError("offline again")); // re-push attempt fails

    await pullChanges();

    await expect(storedCursor()).resolves.toBe("fresh-2"); // new cursor from full pull
    expect(getSyncCache().conversations["stale"]).toBeUndefined(); // stale rows gone
    expect(getSyncCache().conversations["c1"]?.title).toBe("fresh");
    // The pending mutation was re-pushed after the resync — the push attempt
    // failed (offline again) so the outbox work is STILL preserved.
    expect(apiMock.mock.calls.at(-1)?.[0]).toBe("/sync/push");
    await expect(outbox.count()).resolves.toBe(1);
  });

  it("treats 400 INVALID_SYNC_CURSOR the same as 410 (never repairs a cursor)", async () => {
    await getStorageAdapter().set(STORAGE_KEYS.syncCursor, "corrupt");
    apiMock
      .mockRejectedValueOnce(new ApiError(400, { code: "INVALID_SYNC_CURSOR", detail: "bad" }))
      .mockResolvedValueOnce(page({ next_cursor: "new-opaque", has_more: false }))
      .mockResolvedValueOnce({ data: null });
    await pullChanges();
    await expect(storedCursor()).resolves.toBe("new-opaque");
    expect(useSyncStatusStore.getState().conflictPending).toBe(false);
  });

  it("a mid-resync full-pull failure keeps the previous cache (atomic replace)", async () => {
    await getStorageAdapter().set(STORAGE_KEYS.syncCursor, "expired");
    await hydrateSyncCache();
    getSyncCache().conversations["keep"] = { id: "keep", version: 1, title: "keep", page_url: null, page_title: null, updated_at: "" };
    apiMock
      .mockRejectedValueOnce(new ApiError(410, { code: "CURSOR_EXPIRED", detail: "expired" }))
      .mockResolvedValueOnce(page({ next_cursor: "p1", has_more: true }))
      .mockRejectedValueOnce(new ApiError(500, { code: "DATABASE_ERROR", detail: "db" }));
    await pullChanges();
    expect(getSyncCache().conversations["keep"]?.title).toBe("keep"); // untouched
  });
});

describe("flushOutbox — all-or-nothing batches", () => {
  it("flushes in FIFO batches and clears pushed items", async () => {
    await outbox.enqueue({ entity_type: "highlight", action: "create", entity_id: "h1", payload: { a: 1 } });
    await outbox.enqueue({ entity_type: "highlight", action: "update", entity_id: "h2", base_version: 4, payload: { b: 2 } });
    apiMock.mockResolvedValueOnce({ data: null });
    await flushOutbox();
    const call = lastBody();
    expect(call.json.mutations?.[0]).toEqual({ entity_type: "highlight", action: "create", entity_id: "h1", payload: { a: 1 } });
    expect(call.json.mutations?.[1]).toEqual({ entity_type: "highlight", action: "update", entity_id: "h2", base_version: 4, payload: { b: 2 } });
    expect(call.json.mutations?.[0]).not.toHaveProperty("base_version"); // create strips it
    await expect(outbox.count()).resolves.toBe(0);
    expect(useSyncStatusStore.getState().lastSyncedAt).not.toBeNull();
  });

  it("409 SYNC_CONFLICT pauses the queue and raises the conflict (batch intact)", async () => {
    await outbox.enqueue({ entity_type: "highlight", action: "update", entity_id: "h1", base_version: 1, payload: { user_note: "mine" } });
    await outbox.enqueue({ entity_type: "highlight", action: "update", entity_id: "h2", base_version: 1, payload: {} });
    apiMock.mockRejectedValueOnce(
      new ApiError(409, {
        code: "SYNC_CONFLICT",
        detail: "conflict",
        server_record: record("h1", 5, { user_note: "theirs" }),
        client_version: 1,
      }),
    );
    await flushOutbox();
    const status = useSyncStatusStore.getState();
    expect(status.conflictPending).toBe(true);
    expect(status.conflict?.item.entity_id).toBe("h1");
    expect(status.conflict?.serverRecord?.version).toBe(5);
    expect(status.conflict?.deletedElsewhere).toBe(false);
    await expect(outbox.count()).resolves.toBe(2); // queue paused, nothing lost
  });

  it("tombstone 409 (server_record.is_deleted) marks deletedElsewhere", async () => {
    await outbox.enqueue({ entity_type: "highlight", action: "update", entity_id: "h1", base_version: 1, payload: {} });
    apiMock.mockRejectedValueOnce(
      new ApiError(409, {
        code: "SYNC_CONFLICT",
        detail: "deleted elsewhere",
        server_record: record("h1", 9, {}, true),
        client_version: 1,
      }),
    );
    await flushOutbox();
    expect(useSyncStatusStore.getState().conflict?.deletedElsewhere).toBe(true);
  });

  it("Keep Local re-pushes the same payload with the server version as base", async () => {
    await outbox.enqueue({ entity_type: "highlight", action: "update", entity_id: "h1", base_version: 1, payload: { user_note: "mine" } });
    apiMock
      .mockRejectedValueOnce(new ApiError(409, { code: "SYNC_CONFLICT", detail: "x", server_record: record("h1", 5, { user_note: "theirs" }), client_version: 1 }))
      .mockResolvedValueOnce({ data: null });
    await flushOutbox();
    await resolveKeepLocal();
    const push = lastBody();
    expect(push.json.mutations?.[0]).toMatchObject({
      entity_id: "h1",
      action: "update",
      base_version: 5, // forced override from the server's current version
      payload: { user_note: "mine" },
    });
    await expect(outbox.count()).resolves.toBe(0);
    expect(useSyncStatusStore.getState().conflictPending).toBe(false);
  });

  it("Accept Cloud overwrites the local copy and drops the mutation", async () => {
    await hydrateSyncCache();
    await outbox.enqueue({ entity_type: "highlight", action: "update", entity_id: "h1", base_version: 1, payload: { user_note: "mine" } });
    apiMock
      .mockRejectedValueOnce(new ApiError(409, { code: "SYNC_CONFLICT", detail: "x", server_record: record("h1", 5, { user_note: "theirs", color: "blue" }), client_version: 1 }))
      .mockResolvedValueOnce({ data: null }); // the remaining (empty) queue → no push
    await flushOutbox();
    await resolveAcceptCloud();
    expect(getSyncCache().highlights["h1"]?.user_note).toBe("theirs");
    expect(getSyncCache().highlights["h1"]?.version).toBe(5);
    await expect(outbox.count()).resolves.toBe(0);
  });

  it("tombstone resolution: Discard removes the local row without resurrecting", async () => {
    await hydrateSyncCache();
    getSyncCache().highlights["h1"] = { id: "h1", version: 1, page_url: null, highlighted_text: "x", user_note: "mine", color: null, updated_at: "" };
    await outbox.enqueue({ entity_type: "highlight", action: "update", entity_id: "h1", base_version: 1, payload: { user_note: "mine" } });
    apiMock.mockRejectedValueOnce(
      new ApiError(409, { code: "SYNC_CONFLICT", detail: "deleted", server_record: record("h1", 9, {}, true), client_version: 1 }),
    );
    await flushOutbox();
    await resolveDiscardLocal();
    expect(getSyncCache().highlights["h1"]).toBeUndefined(); // removed, not resurrected
    await expect(outbox.count()).resolves.toBe(0);
  });

  it("Recreate on server re-queues a fresh-id create (never a duplicate-id create)", async () => {
    await outbox.enqueue({ entity_type: "highlight", action: "update", entity_id: "h1", base_version: 1, payload: { user_note: "keep" } });
    apiMock
      .mockRejectedValueOnce(new ApiError(409, { code: "SYNC_CONFLICT", detail: "deleted", server_record: record("h1", 9, {}, true), client_version: 1 }))
      .mockResolvedValueOnce({ data: null });
    await flushOutbox();
    await resolveRecreateOnServer();
    const mutation = lastBody().json.mutations?.[0];
    expect(mutation?.action).toBe("create");
    expect(mutation?.entity_id).not.toBe("h1"); // fresh id
    expect(mutation).not.toHaveProperty("base_version");
    expect(mutation?.payload).toEqual({ user_note: "keep" });
  });
});

describe("INVALID_SYNC_MUTATION — quarantine + re-push remainder", () => {
  it("quarantines the BE-identified mutation (field mapping) and re-pushes the rest", async () => {
    await outbox.enqueue({ entity_type: "highlight", action: "create", entity_id: "ok1", payload: {} });
    await outbox.enqueue({ entity_type: "highlight", action: "update", entity_id: "bad", base_version: 1, payload: {} });
    await outbox.enqueue({ entity_type: "highlight", action: "create", entity_id: "ok2", payload: {} });
    apiMock
      .mockRejectedValueOnce(new ApiError(400, { code: "INVALID_SYNC_MUTATION", detail: "bad element", field: "mutations[1]" }))
      .mockResolvedValueOnce({ data: null });
    await flushOutbox();
    expect(useSyncStatusStore.getState().lastQuarantined).toMatchObject({ entity_id: "bad" });
    await expect(outbox.count()).resolves.toBe(0); // ok1+ok2 re-pushed successfully
    const status = useSyncStatusStore.getState();
    expect(status.conflictPending).toBe(false);
  });

  it("without a field mapping, per-item pushes apply valid mutations and quarantine invalid ones", async () => {
    await outbox.enqueue({ entity_type: "highlight", action: "create", entity_id: "good", payload: {} });
    await outbox.enqueue({ entity_type: "highlight", action: "update", entity_id: "broken", base_version: 1, payload: {} });
    apiMock
      .mockRejectedValueOnce(new ApiError(400, { code: "INVALID_SYNC_MUTATION", detail: "unknown" }))
      .mockResolvedValueOnce({ data: null }) // per-item: good applies
      .mockRejectedValueOnce(new ApiError(400, { code: "INVALID_SYNC_MUTATION", detail: "unknown" })); // broken quarantined
    await flushOutbox();
    expect(useSyncStatusStore.getState().lastQuarantined).toMatchObject({ entity_id: "broken" });
    await expect(outbox.count()).resolves.toBe(0);
  });

  it("network failure keeps the queue intact (no drop, retried later)", async () => {
    await outbox.enqueue({ entity_type: "highlight", action: "create", entity_id: "h1", payload: {} });
    apiMock.mockRejectedValueOnce(new TypeError("fetch failed"));
    await flushOutbox();
    await expect(outbox.count()).resolves.toBe(1);
    expect(useSyncStatusStore.getState().conflictPending).toBe(false);
  });
});

describe("dirty-field deferral — pull never clobbers active input", () => {
  it("defers a record whose entity is under edit; applies after blur/submit", async () => {
    await hydrateSyncCache();
    markFieldUnderEdit("highlights.h1");
    apiMock.mockResolvedValueOnce(
      page({ updated_highlights: [record("h1", 7, { page_url: null, highlighted_text: "mới", user_note: "từ thiết bị khác" })] }),
    );
    await pullChanges();
    expect(getSyncCache().highlights["h1"]).toBeUndefined(); // deferred, not applied

    clearFieldUnderEdit("highlights.h1");
    expect(getSyncCache().highlights["h1"]?.version).toBe(7); // applied on release
  });

  it("tombstones are NEVER deferred — the row is removed immediately", async () => {
    await hydrateSyncCache();
    getSyncCache().highlights["h1"] = { id: "h1", version: 1, page_url: null, highlighted_text: "x", user_note: null, color: null, updated_at: "" };
    markFieldUnderEdit("highlights.h1");
    apiMock.mockResolvedValueOnce(page({ updated_highlights: [record("h1", 9, {}, true)] }));
    await pullChanges();
    expect(getSyncCache().highlights["h1"]).toBeUndefined();
  });
});
