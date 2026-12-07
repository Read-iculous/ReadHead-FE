import "fake-indexeddb/auto";
import { beforeEach, expect, it, vi } from "vitest";
import { api, ApiError } from "./apiClient";
import { writeSession } from "./session";
import { dataScope, localRead, localWrite } from "./localData";
import {
  flushSync,
  queueItems,
  resolveQueued,
  submitSyncedMutation,
} from "./syncEngine";
vi.mock("./apiClient", async (original) => ({
  ...(await original<typeof import("./apiClient")>()),
  api: vi.fn(),
}));
const mutation = {
  entity_type: "highlight" as const,
  entity_id: "note",
  action: "update" as const,
  base_version: 3,
  payload: { user_note: "draft" },
};
let session: { userId: string; identity: string; apiOrigin: string };
beforeEach(async () => {
  session = {
    userId: "reader",
    identity: crypto.randomUUID(),
    apiOrigin: "http://example.test",
  };
  await writeSession(session);
  vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);
  vi.mocked(api).mockImplementation(async (path) =>
    path === "/sync/pull"
      ? {
          data: {
            updated_conversations: [],
            updated_highlights: [],
            updated_settings: null,
            next_cursor: "checkpoint",
            has_more: false,
          },
        }
      : { data: { mutations: [] } },
  );
});
it("queues offline edits and flushes only non-AI mutations after reconnection", async () => {
  vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
  await submitSyncedMutation(mutation);
  expect(api).not.toHaveBeenCalled();
  expect((await queueItems()).length).toBe(1);
  vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);
  await flushSync();
  expect(await queueItems()).toEqual([]);
  expect(api).toHaveBeenCalledWith(
    "/sync/push",
    expect.objectContaining({ json: { mutations: [mutation] } }),
  );
  expect(
    vi.mocked(api).mock.calls.every(([path]) => path.startsWith("/sync/")),
  ).toBe(true);
});
it("preserves the draft on conflict and never resurrects a cloud tombstone", async () => {
  vi.mocked(api).mockRejectedValueOnce(
    new ApiError(409, {
      code: "SYNC_CONFLICT",
      detail: "Conflict",
      server_record: { id: "note", version: 4, is_deleted: true },
    }),
  );
  await expect(submitSyncedMutation(mutation)).rejects.toBeInstanceOf(ApiError);
  const [item] = await queueItems();
  expect(item.value.mutation.payload).toEqual({ user_note: "draft" });
  await expect(resolveQueued(item.key, true)).rejects.toThrow();
  await resolveQueued(item.key, false);
  expect(await queueItems()).toEqual([]);
});
it("does not replay an interrupted write, and a cursor reset preserves the outbox", async () => {
  await localWrite(dataScope(session), "outbox", "pending", {
    mutation,
    state: "sending",
  });
  await localWrite(dataScope(session), "sync", "cursor", "expired");
  vi.mocked(api)
    .mockRejectedValueOnce(
      new ApiError(410, { code: "CURSOR_EXPIRED", detail: "Expired" }),
    )
    .mockResolvedValue({
      data: {
        updated_conversations: [],
        updated_highlights: [],
        updated_settings: null,
        next_cursor: "new",
        has_more: false,
      },
    });
  await flushSync();
  expect((await queueItems())[0].value.state).toBe("conflict");
  expect(api).not.toHaveBeenCalledWith("/sync/push", expect.anything());
  expect(await localRead(dataScope(session), "sync", "cursor")).toBe("new");
});
