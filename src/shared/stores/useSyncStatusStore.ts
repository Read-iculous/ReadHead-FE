/**
 * Sync status store (FE-18) — thin derived-status store (state-management.md
 * §2): it holds NO sync data, only the signals the UI needs. Updated
 * exclusively by the networkMonitor mirror (isOnline), the outboxQueue
 * (outboxCount/outboxFull) and the syncClient (lastSyncedAt, conflict,
 * warnings). Consumers: the offline banner, the sync chip ("Synced Xm ago" /
 * "N pending" / "Conflict") and the ConflictResolverModal.
 */
import { create } from "zustand";
import type { ConflictInfo } from "@/shared/types/sync";
import { OUTBOX_MAX_ITEMS } from "@/shared/services/outboxQueue";

export interface SyncStatusState {
  /** Mirrored from useNetworkStore by the sync engine. */
  isOnline: boolean;
  /** Pending mutations awaiting push (from outboxQueue). */
  outboxCount: number;
  /** True when the outbox hit the 500-item refuse-to-queue cap. */
  outboxFull: boolean;
  /** Epoch ms of the last successful sync exchange (null = never). */
  lastSyncedAt: number | null;
  /** A pull/push exchange is currently running. */
  isSyncing: boolean;
  /** A sync conflict awaits user resolution (queue paused until then). */
  conflictPending: boolean;
  conflict: ConflictInfo | null;
  /** Pull hit the max-pages safety cap — "sync taking unusually long". */
  pagesWarning: boolean;
  /** Last mutation quarantined as INVALID_SYNC_MUTATION (toast + detail). */
  lastQuarantined: { entity_type: string; entity_id: string; detail?: string } | null;
  setOnline: (online: boolean) => void;
  setOutboxCount: (count: number) => void;
  markSyncing: (syncing: boolean) => void;
  markSynced: () => void;
  raiseConflict: (conflict: ConflictInfo) => void;
  clearConflict: () => void;
  setPagesWarning: (warning: boolean) => void;
  setLastQuarantined: (entry: SyncStatusState["lastQuarantined"]) => void;
  reset: () => void;
}

const initial = {
  isOnline: true,
  outboxCount: 0,
  outboxFull: false,
  lastSyncedAt: null as number | null,
  isSyncing: false,
  conflictPending: false,
  conflict: null as ConflictInfo | null,
  pagesWarning: false,
  lastQuarantined: null as SyncStatusState["lastQuarantined"],
};

export const useSyncStatusStore = create<SyncStatusState>()((set) => ({
  ...initial,
  setOnline: (online) =>
    set((state) => ({ isOnline: online, outboxFull: online ? false : state.outboxFull })),
  setOutboxCount: (count) => set({ outboxCount: count, outboxFull: count >= OUTBOX_MAX_ITEMS }),
  markSyncing: (syncing) => set({ isSyncing: syncing }),
  markSynced: () => set({ lastSyncedAt: Date.now() }),
  raiseConflict: (conflict) => set({ conflict, conflictPending: true }),
  clearConflict: () => set({ conflict: null, conflictPending: false }),
  setPagesWarning: (pagesWarning) => set({ pagesWarning }),
  setLastQuarantined: (lastQuarantined) => set({ lastQuarantined }),
  reset: () => set({ ...initial }),
}));
