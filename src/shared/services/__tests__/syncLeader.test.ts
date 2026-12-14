/**
 * syncLeader tests (FE-23) — ADR-16 single-writer election across its three
 * coordination tiers: Web Locks (extension contexts), BroadcastChannel
 * claim/heartbeat (web portal tabs) and the bare-context fallback.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { electSyncLeader } from "@/shared/services/syncLeader";

const originalLocks = Object.getOwnPropertyDescriptor(Navigator.prototype, "locks");

afterEach(() => {
  vi.useRealTimers();
  // Restore any navigator.locks stub between tests.
  if (originalLocks) Object.defineProperty(Navigator.prototype, "locks", originalLocks);
  else delete (navigator as unknown as { locks?: unknown }).locks;
  vi.unstubAllGlobals();
});

/** Fake LockManager whose lock is either free or held by "someone else". */
function stubLocks(available: boolean): Array<(lock: unknown) => void> {
  const callbacks: Array<(lock: unknown) => void> = [];
  Object.defineProperty(navigator, "locks", {
    configurable: true,
    value: {
      request: (_name: string, _options: unknown, callback: (lock: unknown) => unknown) => {
        callbacks.push(callback);
        return Promise.resolve(callback(available ? {} : null));
      },
    },
  });
  return callbacks;
}

/** Capturing BroadcastChannel double with manual message delivery. */
function stubBroadcastChannel(): Array<{ onmessage: ((event: { data: unknown }) => void) | null; posted: unknown[]; close: ReturnType<typeof vi.fn> }> {
  const instances: Array<{ onmessage: ((event: { data: unknown }) => void) | null; posted: unknown[]; close: ReturnType<typeof vi.fn> }> = [];
  class FakeChannel {
    onmessage: ((event: { data: unknown }) => void) | null = null;
    posted: unknown[] = [];
    close = vi.fn();
    constructor(_name: string) {
      instances.push(this);
    }
    postMessage(message: unknown): void {
      this.posted.push(message);
    }
  }
  vi.stubGlobal("BroadcastChannel", FakeChannel);
  return instances as never;
}

describe("electSyncLeader — Web Locks tier", () => {
  it("becomes the leader when the lock is available", async () => {
    const callbacks = stubLocks(true);
    const onLead = vi.fn();
    const handle = electSyncLeader(onLead);
    await vi.waitFor(() => expect(callbacks.length).toBeGreaterThan(0));
    await vi.waitFor(() => expect(handle.isLeader()).toBe(true));
    expect(onLead).toHaveBeenCalledTimes(1);
    handle.dispose();
  });

  it("stays a follower when another context holds the lock", async () => {
    stubLocks(false);
    const onLead = vi.fn();
    const handle = electSyncLeader(onLead);
    // Give the election IIFE a beat, then confirm no leadership happened.
    await new Promise<void>((resolve) => setTimeout(resolve, 10));
    expect(handle.isLeader()).toBe(false);
    expect(onLead).not.toHaveBeenCalled();
    handle.dispose();
  });
});

describe("electSyncLeader — BroadcastChannel tier (no Web Locks)", () => {
  it("defers to an existing leader that answers the claim", async () => {
    delete (navigator as unknown as { locks?: unknown }).locks;
    const channels = stubBroadcastChannel();
    vi.useFakeTimers();
    const onLead = vi.fn();
    const handle = electSyncLeader(onLead);
    // Flush the election IIFE's microtasks.
    await vi.advanceTimersByTimeAsync(0);
    const channel = channels[0];
    expect(channel.posted[0]).toEqual({ type: "claim" });
    // Another tab asserts leadership.
    channel.onmessage?.({ data: { type: "i-am-leader" } });
    await vi.advanceTimersByTimeAsync(400); // past the 350ms decision point
    expect(handle.isLeader()).toBe(false);
    expect(onLead).not.toHaveBeenCalled();
    handle.dispose();
    expect(channel.close).toHaveBeenCalled();
  });

  it("takes over after a 350ms silence and answers later claims", async () => {
    delete (navigator as unknown as { locks?: unknown }).locks;
    const channels = stubBroadcastChannel();
    vi.useFakeTimers();
    const onLead = vi.fn();
    const handle = electSyncLeader(onLead);
    await vi.advanceTimersByTimeAsync(400); // no reply → claimant wins
    expect(handle.isLeader()).toBe(true);
    expect(onLead).toHaveBeenCalledTimes(1);
    // A late claimant pings; the leader must re-assert itself.
    const channel = channels[0];
    channel.onmessage?.({ data: { type: "claim" } });
    expect(channel.posted.at(-1)).toEqual({ type: "i-am-leader" });
    handle.dispose();
    expect(channel.close).toHaveBeenCalled();
  });
});

describe("electSyncLeader — bare-context fallback", () => {
  it("leads immediately when no coordination primitive exists", async () => {
    delete (navigator as unknown as { locks?: unknown }).locks;
    vi.stubGlobal("BroadcastChannel", undefined);
    const onLead = vi.fn();
    const handle = electSyncLeader(onLead);
    await new Promise<void>((resolve) => setTimeout(resolve, 5));
    expect(handle.isLeader()).toBe(true);
    expect(onLead).toHaveBeenCalledTimes(1);
    handle.dispose();
  });
});
