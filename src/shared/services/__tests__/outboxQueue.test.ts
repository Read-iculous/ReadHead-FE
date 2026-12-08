/**
 * Outbox queue tests (FE-18) — IndexedDB-backed offline mutation queue with
 * the refuse-to-queue cap (FR-SYN-02): full outbox REJECTS new mutations at
 * enqueue time, queued user work is never FIFO-dropped; `create` mutations
 * never carry `base_version` (BE contract §2.7); FIFO order is preserved.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  OUTBOX_FLUSH_BATCH,
  OUTBOX_MAX_ITEMS,
  OutboxFullError,
  clear,
  count,
  enqueue,
  list,
  onOutboxCountChange,
  remove,
} from "@/shared/services/outboxQueue";

beforeEach(async () => {
  await clear();
});
afterEach(async () => {
  await clear();
  vi.restoreAllMocks();
});

describe("enqueue / FIFO order", () => {
  it("preserves enqueue order across list() calls", async () => {
    await enqueue({ entity_type: "highlight", action: "create", entity_id: "h1", payload: {} });
    await enqueue({ entity_type: "highlight", action: "update", entity_id: "h2", base_version: 3, payload: {} });
    await enqueue({ entity_type: "settings", action: "update", entity_id: "s", base_version: 9, payload: {} });
    const items = await list(10);
    expect(items.map((item) => item.entity_id)).toEqual(["h1", "h2", "s"]);
    expect(await count()).toBe(3);
  });

  it("strips base_version from create mutations entirely (never 400 INVALID_SYNC_MUTATION)", async () => {
    await enqueue({
      entity_type: "conversation",
      action: "create",
      entity_id: "c1",
      base_version: 4, // callers must not attach it; the queue strips it defensively
      payload: { title: "x" },
    });
    const [item] = await list(1);
    expect(item.action).toBe("create");
    expect(item).not.toHaveProperty("base_version");
  });

  it("keeps base_version on update/delete mutations", async () => {
    await enqueue({ entity_type: "highlight", action: "delete", entity_id: "h9", base_version: 7, payload: {} });
    const [item] = await list(1);
    expect(item.base_version).toBe(7);
  });

  it("remove() drops exactly the targeted item", async () => {
    const first = await enqueue({ entity_type: "highlight", action: "create", entity_id: "a", payload: {} });
    await enqueue({ entity_type: "highlight", action: "create", entity_id: "b", payload: {} });
    await remove(first.id);
    const items = await list(10);
    expect(items.map((item) => item.entity_id)).toEqual(["b"]);
  });
});

describe("refuse-to-queue (FR-SYN-02)", () => {
  it("rejects mutation #501 at enqueue time with OutboxFullError", async () => {
    for (let i = 0; i < OUTBOX_MAX_ITEMS; i += 1) {
      await enqueue({ entity_type: "highlight", action: "create", entity_id: `h${i}`, payload: {} });
    }
    expect(await count()).toBe(OUTBOX_MAX_ITEMS);
    await expect(
      enqueue({ entity_type: "highlight", action: "create", entity_id: "overflow", payload: {} }),
    ).rejects.toBeInstanceOf(OutboxFullError);
    // Nothing queued was dropped.
    expect(await count()).toBe(OUTBOX_MAX_ITEMS);
    const items = await list(OUTBOX_MAX_ITEMS);
    expect(items.some((item) => item.entity_id === "overflow")).toBe(false);
    expect(items.some((item) => item.entity_id === "h0")).toBe(true);
  });

  it("list() respects the flush batch size (batches of 100)", async () => {
    for (let i = 0; i < OUTBOX_FLUSH_BATCH + 5; i += 1) {
      await enqueue({ entity_type: "highlight", action: "create", entity_id: `h${i}`, payload: {} });
    }
    expect(await list()).toHaveLength(OUTBOX_FLUSH_BATCH);
    expect(await list(OUTBOX_MAX_ITEMS)).toHaveLength(OUTBOX_FLUSH_BATCH + 5);
  });

  it("notifies count listeners on enqueue and remove", async () => {
    const listener = vi.fn();
    const unsubscribe = onOutboxCountChange(listener);
    await vi.waitFor(() => expect(listener).toHaveBeenCalledWith(0));
    const item = await enqueue({ entity_type: "highlight", action: "create", entity_id: "x", payload: {} });
    await vi.waitFor(() => expect(listener).toHaveBeenCalledWith(1));
    await remove(item.id);
    await vi.waitFor(() => expect(listener).toHaveBeenCalledWith(0));
    unsubscribe();
  });
});
