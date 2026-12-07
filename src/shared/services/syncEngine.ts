import { api, ApiError, currentIdentity } from "./apiClient";
import { readSession } from "./session";
import {
  dataScope,
  localEntries,
  localRead,
  localRemove,
  localWrite,
} from "./localData";
import type { Envelope, Settings } from "@/shared/types/api";
import type { Conversation, Highlight } from "@/shared/types/api/library";
export interface SyncMutation {
  entity_type: "conversation" | "highlight" | "settings";
  entity_id: string;
  action: "update" | "delete";
  base_version: number;
  payload: unknown;
}
export interface QueueItem {
  mutation: SyncMutation;
  state: "pending" | "sending" | "conflict";
  detail?: string;
  server?: Record<string, unknown>;
}
interface PullPage {
  updated_conversations: Conversation[];
  updated_highlights: Highlight[];
  updated_settings: Settings | null;
  next_cursor: string;
  has_more: boolean;
  total_items_in_page: number;
}
const listeners = new Set<() => void>();
const syncChannel =
  typeof BroadcastChannel !== "undefined"
    ? new BroadcastChannel("readhead-sync-events")
    : null;
if (syncChannel)
  syncChannel.onmessage = () => {
    for (const listener of listeners) listener();
  };
export const subscribeSync = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};
function changed() {
  syncChannel?.postMessage({ type: "changed" });
  for (const listener of listeners) listener();
  if (typeof window !== "undefined")
    window.dispatchEvent(new Event("readhead:sync"));
}
const lock = <T>(scope: string, fn: () => Promise<T>) =>
  navigator.locks
    ? navigator.locks.request(`readhead-sync:${scope}`, fn)
    : fn();
export async function queueItems() {
  const session = await currentIdentity();
  return localEntries<QueueItem>(dataScope(session), "outbox");
}
export async function submitSyncedMutation(mutation: SyncMutation) {
  const session = await currentIdentity();
  const scope = dataScope(session);
  await lock(scope, async () => {
    const queue = await localEntries<QueueItem>(scope, "outbox");
    // One unresolved change per entity avoids manufacturing base versions.
    if (
      queue.some(
        (item) =>
          item.value.mutation.entity_id === mutation.entity_id &&
          item.value.mutation.entity_type === mutation.entity_type,
      )
    )
      throw new Error(
        "Mục này có thay đổi đang chờ. Đồng bộ hoặc xử lý xung đột trước khi sửa tiếp.",
      );
    await localWrite(scope, "outbox", crypto.randomUUID(), {
      mutation,
      state: "pending",
    } satisfies QueueItem);
  });
  changed();
  if (navigator.onLine !== false) await flushSync();
}
export async function flushSync() {
  const session = await currentIdentity();
  const scope = dataScope(session);
  return lock(scope, async () => {
    if ((await readSession())?.identity !== session.identity) return;
    let count = 0;
    for (const { key, value } of await localEntries<QueueItem>(
      scope,
      "outbox",
    )) {
      if (value.state === "conflict") break;
      // A worker/document may have closed after the server committed. Never
      // replay an ambiguous write; pull below, then ask for a user decision.
      if (value.state === "sending") {
        await localWrite(scope, "outbox", key, {
          ...value,
          state: "conflict",
          detail:
            "Chưa xác định lần lưu trước đã hoàn tất. Kiểm tra bản trên máy chủ trước khi quyết định.",
        });
        break;
      }
      await localWrite(scope, "outbox", key, { ...value, state: "sending" });
      try {
        await api("/sync/push", {
          method: "POST",
          json: { mutations: [value.mutation] },
          expectedIdentity: session.identity,
        });
        await localRemove(scope, "outbox", key);
        count++;
      } catch (error) {
        const conflict =
          error instanceof ApiError && error.body.code === "SYNC_CONFLICT";
        const definiteFailure = error instanceof ApiError && error.status < 500;
        await localWrite(scope, "outbox", key, {
          ...value,
          state: conflict || !definiteFailure ? "conflict" : "pending",
          detail: error instanceof Error ? error.message : "Chưa đồng bộ được",
          ...(conflict
            ? {
                server: (error as ApiError).body.server_record as
                  | Record<string, unknown>
                  | undefined,
              }
            : {}),
        });
        changed();
        throw error;
      }
    }
    let cursor = (await localRead<string>(scope, "sync", "cursor")) || null;
    let reset = false;
    const staged = new Map<string, unknown>(
      Object.entries(
        (await localRead<Record<string, unknown>>(scope, "sync", "snapshot")) ||
          {},
      ),
    );
    for (let page = 0; page < 500; page++) {
      let result: Envelope<PullPage>;
      try {
        result = await api<Envelope<PullPage>>("/sync/pull", {
          method: "POST",
          json: { cursor, limit: 100 },
          expectedIdentity: session.identity,
        });
      } catch (error) {
        if (error instanceof ApiError && error.status === 410 && !reset) {
          cursor = null;
          reset = true;
          staged.clear();
          continue;
        }
        throw error;
      }
      for (const record of result.data.updated_conversations)
        staged.set(`conversation:${record.id}`, record);
      for (const record of result.data.updated_highlights)
        staged.set(`highlight:${record.id}`, record);
      if (result.data.updated_settings)
        staged.set("settings", result.data.updated_settings);
      cursor = result.data.next_cursor;
      if (!result.data.has_more) {
        // Only checkpoint a complete pull. Expired-cursor recovery never touches outbox.
        await localWrite(scope, "sync", "snapshot", Object.fromEntries(staged));
        await localWrite(scope, "sync", "cursor", cursor);
        changed();
        return count;
      }
    }
    throw new Error("Lượt đồng bộ quá lớn. Hãy thử lại.");
  });
}
export async function resolveQueued(
  key: string,
  keepLocal: boolean,
  server?: Record<string, unknown>,
) {
  const session = await currentIdentity();
  const scope = dataScope(session);
  await lock(scope, async () => {
    const value = await localRead<QueueItem>(scope, "outbox", key);
    if (!value) return;
    if (!keepLocal) await localRemove(scope, "outbox", key);
    else {
      const cloud = server || value.server;
      if (!cloud || cloud.is_deleted || typeof cloud.version !== "number")
        throw new Error(
          "Cần bản máy chủ hiện tại. Mục đã xóa không thể ghi đè.",
        );
      await localWrite(scope, "outbox", key, {
        mutation: { ...value.mutation, base_version: cloud.version },
        state: "pending",
      } satisfies QueueItem);
    }
  });
  changed();
}

export async function inspectQueued(key: string) {
  const session = await currentIdentity();
  const scope = dataScope(session);
  return lock(scope, async () => {
    const item = await localRead<QueueItem>(scope, "outbox", key);
    if (!item) return;
    let cursor: string | null = null;
    for (let page = 0; page < 500; page++) {
      const { data }: Envelope<PullPage> = await api<Envelope<PullPage>>(
        "/sync/pull",
        {
          method: "POST",
          json: { cursor, limit: 100 },
          expectedIdentity: session.identity,
        },
      );
      const source =
        item.mutation.entity_type === "conversation"
          ? data.updated_conversations
          : item.mutation.entity_type === "highlight"
            ? data.updated_highlights
            : data.updated_settings
              ? [data.updated_settings]
              : [];
      const record = source.find(
        (record) => record.id === item.mutation.entity_id,
      );
      if (record) {
        await localWrite(scope, "outbox", key, {
          ...item,
          state: "conflict",
          server: record,
        });
        changed();
        return;
      }
      if (!data.has_more) break;
      cursor = data.next_cursor;
    }
    throw new Error(
      "Không tìm thấy mục trên máy chủ. Bạn có thể bỏ thay đổi trên máy; mục đã xóa không được tự tạo lại.",
    );
  });
}
export async function projectQueued<T>(value: T, path: string): Promise<T> {
  if (
    !value ||
    typeof value !== "object" ||
    !("items" in value) ||
    !Array.isArray(value.items)
  )
    return value;
  const type = path.startsWith("/conversations?")
    ? "conversation"
    : path.startsWith("/reading/highlights?")
      ? "highlight"
      : null;
  if (!type) return value;
  const queued = (await queueItems()).filter(
    (item) => item.value.mutation.entity_type === type,
  );
  const items = value.items.flatMap((record: unknown) => {
    if (!record || typeof record !== "object" || !("id" in record))
      return [record];
    const pending = queued.find(
      (item) => item.value.mutation.entity_id === record.id,
    )?.value.mutation;
    if (!pending) return [record];
    if (pending.action === "delete") return [];
    return [{ ...record, ...(pending.payload as Record<string, unknown>) }];
  });
  return { ...value, items };
}
