/**
 * F02-C8 — the worker's SYNC_ENQUEUE relay: content scripts land their
 * offline mutations in the EXTENSION-origin outbox (the only one the panel
 * sync-leader can read). Foreign/iframe senders are refused.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { backgroundMessageHandlers } from "@/extension/background/lifecycle";
import { installChromeMock, uninstallChromeMock } from "./chromeMock";
import { list } from "@/shared/services/outboxQueue";

beforeEach(() => {
  vi.clearAllMocks();
  installChromeMock();
  localStorage.clear();
});

afterEach(() => {
  uninstallChromeMock();
});

const MUTATION = {
  entity_type: "highlight" as const,
  action: "update" as const,
  entity_id: "h-9",
  base_version: 2,
  payload: { user_note: "ghi chú offline F02-C8" },
};

describe("SYNC_ENQUEUE worker relay (F02-C8)", () => {
  it("enqueues a top-frame http(s) mutation into the extension outbox", async () => {
    const handler = backgroundMessageHandlers().SYNC_ENQUEUE;
    expect(handler).toBeTypeOf("function");

    const reply = await handler!(
      { type: "SYNC_ENQUEUE", mutation: MUTATION },
      { frameId: 0, url: "http://spa.test/a" } as chrome.runtime.MessageSender,
    );

    expect(reply).toMatchObject({ ok: true });
    const items = await list();
    expect(items).toHaveLength(1);
    expect(items[0]?.entity_id).toBe("h-9");
    expect(items[0]?.base_version).toBe(2);
  });

  it("refuses a foreign sender id", async () => {
    const handler = backgroundMessageHandlers().SYNC_ENQUEUE;

    const reply = await handler!(
      { type: "SYNC_ENQUEUE", mutation: MUTATION },
      { id: "foreign-extension", frameId: 0, url: "http://spa.test/a" } as chrome.runtime.MessageSender,
    );

    expect(reply).toMatchObject({ ok: false });
    expect(await list()).toHaveLength(0);
  });

  it("refuses an iframe (subframe) sender", async () => {
    const handler = backgroundMessageHandlers().SYNC_ENQUEUE;

    const reply = await handler!(
      { type: "SYNC_ENQUEUE", mutation: MUTATION },
      { frameId: 1, url: "http://spa.test/iframe" } as chrome.runtime.MessageSender,
    );

    expect(reply).toMatchObject({ ok: false });
    expect(await list()).toHaveLength(0);
  });
});
