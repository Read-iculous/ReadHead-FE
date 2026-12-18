/**
 * Offline outbox queue (FE-18) — IndexedDB-backed (`sync_outbox`, fallback
 * to a localStorage mirror where IDB is unavailable) queue of local
 * mutations awaiting `POST /sync/push`.
 *
 * Discipline (`FR-SYN-02`, ADR-07):
 *  - Capped at 500 items with a **refuse-to-queue policy**: when full, new
 *    mutations are REJECTED at enqueue time (queued user work is never
 *    silently dropped FIFO — the user keeps control); the UI blocks further
 *    mutations with a strong warning + "pending changes: N/500" indicator.
 *  - Enqueue order is preserved (auto-increment id); the flusher drains in
 *    batches of 100 on the network-online event (single-writer leader only,
 *    ADR-16 — see syncClient).
 */
import { createIdbStore, type IdbStore } from "./idb";
import { message } from "./messageCatalog";
import type { OutboxItem, SyncMutation } from "@/shared/types/sync";

export const OUTBOX_MAX_ITEMS = 500;
export const OUTBOX_FLUSH_BATCH = 100;

const DB_NAME = "readhead_sync";
const STORE_NAME = "sync_outbox";
const FALLBACK_KEY = "readhead_sync_outbox_fallback";

/** Thrown at enqueue time when the outbox is full (refuse-to-queue). */
export class OutboxFullError extends Error {
  readonly queuedCount: number;
  constructor(queuedCount: number) {
    super(
      message(
        "common.errors.outboxFull",
        "Bộ nhớ ngoại tuyến đã đầy. Kết nối lại Internet để đồng bộ trước khi tiếp tục — thay đổi mới không thể lưu offline.",
      ),
    );
    this.name = "OutboxFullError";
    this.queuedCount = queuedCount;
  }
}

const store: IdbStore = createIdbStore(DB_NAME, STORE_NAME, FALLBACK_KEY);

/** Count-change notifier (the sync status store subscribes via the engine). */
type CountListener = (count: number) => void;
const countListeners = new Set<CountListener>();
function notifyCount(count: number): void {
  for (const listener of countListeners) listener(count);
}
export function onOutboxCountChange(listener: CountListener): () => void {
  countListeners.add(listener);
  void count().then(notifyCount);
  return () => countListeners.delete(listener);
}

export async function count(): Promise<number> {
  return (await store.getAll<OutboxItem>()).length;
}

export async function list(limit = OUTBOX_FLUSH_BATCH): Promise<OutboxItem[]> {
  const items = await store.getAll<OutboxItem>();
  items.sort((a, b) => a.id - b.id); // FIFO by enqueue order
  return items.slice(0, limit);
}

/**
 * Queue a mutation. `create` mutations must NOT carry `base_version` (BE
 * contract §2.7 — sending one is `400 INVALID_SYNC_MUTATION`); the field is
 * stripped defensively here regardless of what the caller passed.
 * Refuse-to-queue when full — NEVER FIFO-evict queued user work.
 */
export async function enqueue(mutation: SyncMutation): Promise<OutboxItem> {
  const items = await store.getAll<OutboxItem>();
  if (items.length >= OUTBOX_MAX_ITEMS) {
    throw new OutboxFullError(items.length);
  }
  const nextId = items.reduce((max, item) => Math.max(max, item.id), 0) + 1;
  const item: OutboxItem = {
    ...(mutation as Omit<SyncMutation, "base_version"> & { base_version?: number }),
    id: nextId,
    queued_at: Date.now(),
  };
  if (mutation.action === "create") delete item.base_version; // never attach (BE §2.7)
  // The store uses IN-LINE keys (`keyPath: "id"`): `put(value, key)` throws a
  // DataError there — the item carries its own id, so always key-less put.
  await store.put(item);
  notifyCount(items.length + 1);
  return item;
}

export async function remove(id: number): Promise<void> {
  await store.delete(id);
  notifyCount(await count());
}

/** Test/purge helper: wipe the whole queue. */
export async function clear(): Promise<void> {
  await store.clear();
  notifyCount(0);
}
