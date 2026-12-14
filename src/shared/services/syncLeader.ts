/**
 * Single-writer sync leader election (FE-18) — ADR-16, known-issues §10.4.
 *
 * Side Panel, popup, SW and the Web Dashboard tab can each run the sync
 * client at the same time → double pulls and duplicate pushes. ONLY the
 * leader flushes/pulls; followers queue locally and never touch the network:
 *  - Extension contexts (side panel, popup, SW) coordinate through the
 *    **Web Locks API** — the lock holder is the leader; a dead context
 *    releases its lock and a follower's retry acquires it.
 *  - Web-portal tabs (same origin) coordinate through a **BroadcastChannel**
 *    claim/heartbeat protocol.
 *
 * `navigator.locks` is checked first (available in all modern browser
 * contexts); the BroadcastChannel path covers environments without it.
 */
import { isChromeExtensionEnvironment } from "./storageAdapter";

const LEADER_CHANNEL = "readhead_sync_leader";

export interface SyncLeaderHandle {
  /** True while this context is the leader (readable for tests). */
  isLeader: () => boolean;
  /** Detach listeners / release the lock attempt loop. */
  dispose: () => void;
}

/**
 * Run `onLead` exactly once when this context becomes the leader. Returns a
 * handle; `dispose()` stops re-election attempts (the Web Locks request
 * itself ends when the context dies — nothing to revoke manually).
 */
export function electSyncLeader(onLead: () => void): SyncLeaderHandle {
  let leader = false;

  const becomeLeader = (): void => {
    if (leader) return;
    leader = true;
    onLead();
  };

  const tryWebLocks = async (): Promise<boolean> => {
    const locks = (navigator as Navigator & { locks?: LockManager }).locks;
    if (!locks?.request) return false;
    void locks
      .request(LEADER_CHANNEL, { ifAvailable: true }, (lock) => {
        if (!lock) return Promise.resolve(); // someone else leads — stay follower
        becomeLeader();
        // Hold the lock until this context dies (never resolves).
        return new Promise<void>(() => undefined);
      })
      .catch(() => undefined);
    return true;
  };

  const tryBroadcastChannel = (): boolean => {
    if (typeof BroadcastChannel === "undefined") return false;
    const channel = new BroadcastChannel(LEADER_CHANNEL);
    let decided = false;
    const post = (message: { type: "claim" | "i-am-leader" }): void => {
      try {
        channel.postMessage(message);
      } catch {
        // Channel closed — ignore.
      }
    };
    channel.onmessage = (event: MessageEvent) => {
      const data = event.data as { type?: string };
      if (data?.type === "i-am-leader") decided = true; // a leader exists
      if (data?.type === "claim" && leader) post({ type: "i-am-leader" });
    };
    // Claim: ask who leads, wait a beat for an assertion, else take over.
    post({ type: "claim" });
    setTimeout(() => {
      if (!decided) becomeLeader();
    }, 350);
    // Re-assert leadership periodically so late claimants see us.
    const heartbeat = setInterval(() => {
      if (leader) post({ type: "i-am-leader" });
    }, 10_000);
    const originalDispose = handle.dispose;
    handle.dispose = (): void => {
      clearInterval(heartbeat);
      channel.close();
      originalDispose();
    };
    return true;
  };

  const handle: SyncLeaderHandle = {
    isLeader: () => leader,
    dispose: () => undefined,
  };

  void (async () => {
    if (await tryWebLocks()) return;
    if (tryBroadcastChannel()) return;
    // No coordination primitive (bare jsdom/tests): single context — lead.
    if (isChromeExtensionEnvironment() === false) becomeLeader();
  })();

  // Followers retry periodically (a leader dying frees the lock/seat).
  const retry = setInterval(() => {
    if (leader) return;
    void tryWebLocks();
  }, 30_000);
  const originalDispose2 = handle.dispose;
  handle.dispose = (): void => {
    clearInterval(retry);
    originalDispose2();
  };

  return handle;
}
