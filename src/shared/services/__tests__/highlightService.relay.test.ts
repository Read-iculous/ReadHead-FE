/**
 * F02-C8 outbox relay — highlightService routes content-script offline
 * mutations through the service worker (`SYNC_ENQUEUE`) because the outbox
 * IndexedDB is ORIGIN-partitioned: a direct enqueue from the content script
 * (http(s) origin) is invisible to the panel sync-leader (extension origin,
 * ADR-16) forever. Panel/portal contexts enqueue directly.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { updateHighlight } from "@/shared/services/highlightService";
import { list } from "@/shared/services/outboxQueue";

const sendMessage = vi.fn();

beforeEach(() => {
  sendMessage.mockReset();
  localStorage.clear();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function stubContentScriptContext(relay = sendMessage): void {
  vi.stubGlobal("chrome", { runtime: { id: "test-ext-id", sendMessage: relay } });
}

function setOffline(offline: boolean): void {
  Object.defineProperty(navigator, "onLine", { value: offline, configurable: true });
}

describe("highlightService — SYNC_ENQUEUE relay (F02-C8)", () => {
  it("relays an offline update through the service worker in a content-script context", async () => {
    stubContentScriptContext();
    sendMessage.mockResolvedValue({ ok: true, id: 1 });
    setOffline(false); // service reachable, but navigator.onLine=false → outbox path

    const result = await updateHighlight("h-1", { user_note: "ghi chú offline F02-C8" }, 3);

    expect(result).toBeNull(); // queued, not server-confirmed
    expect(sendMessage).toHaveBeenCalledTimes(1);
    const [message] = sendMessage.mock.calls[0] as [{ type: string; mutation: { entity_type: string; action: string; entity_id: string; base_version: number; payload: { user_note: string } } }];
    expect(message.type).toBe("SYNC_ENQUEUE");
    expect(message.mutation).toEqual({
      entity_type: "highlight",
      action: "update",
      entity_id: "h-1",
      base_version: 3,
      payload: { user_note: "ghi chú offline F02-C8" },
    });
    // The content-script local DB must NOT hold the item (relay, no copy).
    expect(await list()).toHaveLength(0);
  });

  it("surfaces a relay failure (outbox full / foreign sender) as a throw", async () => {
    stubContentScriptContext();
    sendMessage.mockResolvedValue({ ok: false, error: "outbox full" });
    setOffline(false);

    await expect(updateHighlight("h-2", { user_note: "x" }, 1)).rejects.toThrow("outbox full");
  });

  it("enqueues directly in an extension/portal context (no chrome.runtime.id on http:)", async () => {
    setOffline(false);
    // jsdom: no chrome global → NOT a content-script context → local outbox.

    await updateHighlight("h-3", { user_note: "direct" }, 2);

    const items = await list();
    expect(items).toHaveLength(1);
    expect(items[0]?.entity_id).toBe("h-3");
  });

  it("relays an offline delete tombstone through the worker too", async () => {
    stubContentScriptContext();
    sendMessage.mockResolvedValue({ ok: true, id: 2 });
    setOffline(false);

    const result = await updateHighlight("h-4", { color: "yellow" }, 1);
    expect(result).toBeNull();
    const [message] = sendMessage.mock.calls[0] as [{ mutation: { action: string } }];
    expect(message.mutation.action).toBe("update");
  });
});
