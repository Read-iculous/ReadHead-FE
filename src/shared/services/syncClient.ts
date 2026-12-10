/**
 * Multi-device incremental sync client (FE-18) â€” Feature J (`FR-SYN-01~08`),
 * ADR-07 (offline-first, zero silent overwrites/drops), ADR-13.
 *
 * Invariants the whole module is built around:
 *  - **The cursor is OPAQUE** (BE contract Â§2.7): `next_cursor` is stored and
 *    echoed VERBATIM â€” never parsed, decoded, constructed or repaired.
 *  - **Batch push is all-or-nothing** server-side: on `409 SYNC_CONFLICT` /
 *    `400 INVALID_SYNC_MUTATION` the whole batch failed; the queue pauses
 *    (conflict modal) or the offending mutation is quarantined, then the
 *    remaining valid mutations are re-pushed â€” nothing applied twice/lost.
 *  - **`410 CURSOR_EXPIRED` / `400 INVALID_SYNC_CURSOR` â‡’ full resync**: the
 *    cursor is cleared, a staging cache is rebuilt from a full pull
 *    (`cursor: null`) and atomically replaces the local cache ONLY after the
 *    full pull succeeded. Pending outbox mutations are preserved throughout
 *    and re-pushed afterwards (conflicts surface at push time).
 *  - **Single-writer (ADR-16)**: only the leader (Web Locks in extension
 *    contexts, BroadcastChannel on the web portal) pulls/flushes; followers
 *    queue locally and never touch the network.
 *  - **Pull never clobbers active input**: records whose fields are under
 *    active edit (dirty-field registry) are deferred until blur/submit.
 */
import { ApiError, api } from "./apiClient";
import { getStorageAdapter, STORAGE_KEYS } from "./storageAdapter";
import * as outbox from "./outboxQueue";
import { electSyncLeader, type SyncLeaderHandle } from "./syncLeader";
import { useNetworkStore } from "@/shared/stores/useNetworkStore";
import { useSyncStatusStore } from "@/shared/stores/useSyncStatusStore";
import { useSettingsStore } from "@/shared/stores/useSettingsStore";
import type {
  ConflictInfo,
  OutboxItem,
  SyncCache,
  SyncEntityType,
  SyncMutation,
  SyncPullResponse,
  SyncRecord,
  SyncedConversation,
  SyncedHighlight,
} from "@/shared/types/sync";
import type { Settings } from "@/shared/types/settings";

const PULL_LIMIT = 100;
/** Safety cap against a misbehaving `has_more: true` loop (never spin). */
const MAX_PULL_PAGES = 100;

const status = useSyncStatusStore;

// ---------------------------------------------------------------------------
// Opaque cursor storage â€” verbatim in, verbatim out.
// ---------------------------------------------------------------------------

async function getStoredCursor(): Promise<string | null> {
  const cursor = await getStorageAdapter().get<string>(STORAGE_KEYS.syncCursor);
  return typeof cursor === "string" && cursor.length > 0 ? cursor : null;
}

async function storeCursor(cursor: string | null): Promise<void> {
  const adapter = getStorageAdapter();
  if (cursor === null) await adapter.remove(STORAGE_KEYS.syncCursor).catch(() => undefined);
  else await adapter.set(STORAGE_KEYS.syncCursor, cursor).catch(() => undefined);
}

// ---------------------------------------------------------------------------
// Local synced cache (conversations + highlights) â€” staging-capable.
// ---------------------------------------------------------------------------

let cache: SyncCache = { conversations: {}, highlights: {} };

export function getSyncCache(): SyncCache {
  return cache;
}

async function persistCache(): Promise<void> {
  await getStorageAdapter().set(STORAGE_KEYS.syncCache, cache).catch(() => undefined);
}

export async function hydrateSyncCache(): Promise<void> {
  const stored = await getStorageAdapter().get<SyncCache>(STORAGE_KEYS.syncCache).catch(() => null);
  if (stored && typeof stored === "object") {
    cache = {
      conversations: stored.conversations ?? {},
      highlights: stored.highlights ?? {},
    };
  }
}

function recordToConversation(record: SyncRecord): SyncedConversation {
  return {
    id: record.id,
    version: record.version,
    title: typeof record.title === "string" ? record.title : null,
    page_url: typeof record.page_url === "string" ? record.page_url : null,
    page_title: typeof record.page_title === "string" ? record.page_title : null,
    updated_at: record.updated_at,
  };
}

function recordToHighlight(record: SyncRecord): SyncedHighlight {
  return {
    id: record.id,
    version: record.version,
    page_url: typeof record.page_url === "string" ? record.page_url : null,
    highlighted_text: typeof record.highlighted_text === "string" ? record.highlighted_text : "",
    user_note: typeof record.user_note === "string" ? record.user_note : null,
    color: typeof record.color === "string" ? record.color : null,
    updated_at: record.updated_at,
  };
}

/** Tombstones remove the local row immediately; live records upsert. */
function applyRecordToCache(kind: "conversations" | "highlights", record: SyncRecord): void {
  const bucket = { ...cache[kind] };
  if (record.is_deleted) delete bucket[record.id];
  else bucket[record.id] = kind === "conversations"
    ? recordToConversation(record)
    : recordToHighlight(record);
  cache = { ...cache, [kind]: bucket };
}

// ---------------------------------------------------------------------------
// Dirty-field registry â€” pulls never clobber a field under active edit.
// ---------------------------------------------------------------------------

const dirtyFields = new Set<string>();
/** Deferred records with the keys currently blocking them (blur/submit). */
const deferredRecords = new Map<
  string,
  { kind: "conversations" | "highlights"; record: SyncRecord; blockedBy: Set<string> }
>();

export function markFieldUnderEdit(key: string): void {
  dirtyFields.add(key);
}

export function clearFieldUnderEdit(key: string): void {
  dirtyFields.delete(key);
  // Re-apply every deferred record whose fields are ALL released (blur/submit).
  for (const [deferKey, deferred] of [...deferredRecords]) {
    if ([...deferred.blockedBy].every((blocked) => !dirtyFields.has(blocked))) {
      deferredRecords.delete(deferKey);
      applyRecordToCache(deferred.kind, deferred.record);
    }
  }
  void persistCache();
}

function isRecordUnderEdit(kind: "conversations" | "highlights", record: SyncRecord): boolean {
  return dirtyFields.has(`${kind}.${record.id}`);
}

// ---------------------------------------------------------------------------
// Settings application â€” monotonic version, device mirrors.
// ---------------------------------------------------------------------------

function applySettingsRecord(record: SyncRecord): void {
  // Contract §10: the settings row IS the settings object (flat columns +
  // version) — there is no nested payload.
  const incoming = { ...record, version: record.version } as unknown as Partial<Settings> & {
    version: number;
  };
  if (typeof incoming !== "object" || incoming === null) return;
  const current = useSettingsStore.getState().settings;
  if (current && incoming.version <= current.version) return; // never regress
  void useSettingsStore.getState().applyServerSettings(incoming as Settings);
}

// ---------------------------------------------------------------------------
// Pull â€” incremental pages with the opaque cursor.
// ---------------------------------------------------------------------------

let pulling = false;

export async function pullChanges(): Promise<void> {
  if (pulling) return;
  pulling = true;
  status.getState().markSyncing(true);
  try {
    let cursor = await getStoredCursor();
    let pages = 0;
    while (true) {
      let page: SyncPullResponse;
      try {
        page = await api<SyncPullResponse>("/sync/pull", {
          method: "POST",
          json: { cursor, limit: PULL_LIMIT },
        });
      } catch (error) {
        if (await handleCursorRecovery(error)) return; // full resync ran
        return; // network / 5xx / auth â€” silent stop, retried on next cycle
      }
      applyPullPage(page);
      // Echo the opaque cursor verbatim â€” never parse/transform it.
      if (page.next_cursor) {
        cursor = page.next_cursor;
        await storeCursor(cursor);
      }
      if (!page.has_more) {
        status.getState().setPagesWarning(false);
        status.getState().markSynced();
        return;
      }
      pages += 1;
      if (pages >= MAX_PULL_PAGES) {
        // Loop guard: retain the last valid cursor, warn, never spin.
        status.getState().setPagesWarning(true);
        return;
      }
    }
  } finally {
    pulling = false;
    status.getState().markSyncing(false);
  }
}

function applyPullPage(page: SyncPullResponse): void {
  for (const record of page.updated_conversations) {
    if (isRecordUnderEdit("conversations", record) && !record.is_deleted) {
      deferredRecords.set(`conversations:${record.id}`, {
        kind: "conversations",
        record,
        blockedBy: new Set([`conversations.${record.id}`]),
      });
      continue;
    }
    applyRecordToCache("conversations", record);
  }
  for (const record of page.updated_highlights) {
    if (isRecordUnderEdit("highlights", record) && !record.is_deleted) {
      deferredRecords.set(`highlights:${record.id}`, {
        kind: "highlights",
        record,
        blockedBy: new Set([`highlights.${record.id}`]),
      });
      continue;
    }
    applyRecordToCache("highlights", record);
  }
  for (const record of page.updated_settings ? [page.updated_settings] : []) {
    applySettingsRecord(record);
  }
  void persistCache();
}

/** `410 CURSOR_EXPIRED` / `400 INVALID_SYNC_CURSOR` â‡’ full resync (FR-SYN-02). */
async function handleCursorRecovery(error: unknown): Promise<boolean> {
  const recoverable =
    error instanceof ApiError &&
    (error.status === 410 ||
      (error.status === 400 && error.code === "INVALID_SYNC_CURSOR"));
  if (!recoverable) return false;
  await fullResync();
  return true;
}

/**
 * Full resync: clear cursor â†’ full pull into a STAGING cache â†’ atomic
 * replace only after success. Outbox mutations are untouched and re-pushed
 * afterwards; conflicts against fresh state surface at push time.
 */
export async function fullResync(): Promise<void> {
  await storeCursor(null); // corrupt/expired cursor is cleared, never repaired
  const staging: SyncCache = { conversations: {}, highlights: {} };
  let settingsStaging: SyncRecord | null = null;
  let cursor: string | null = null;
  let pages = 0;
  while (true) {
    let page: SyncPullResponse;
    try {
      page = await api<SyncPullResponse>("/sync/pull", {
        method: "POST",
        json: { cursor, limit: PULL_LIMIT },
      });
    } catch {
      // Full pull failed midway: keep the previous cache + retry later â€”
      // nothing was replaced (atomic-replace discipline).
      return;
    }
    for (const record of page.updated_conversations) {
      if (!record.is_deleted) staging.conversations[record.id] = recordToConversation(record);
    }
    for (const record of page.updated_highlights) {
      if (!record.is_deleted) staging.highlights[record.id] = recordToHighlight(record);
    }
    const latestSettings = page.updated_settings;
    if (latestSettings && !latestSettings.is_deleted) settingsStaging = latestSettings;
    if (page.next_cursor) cursor = page.next_cursor; // verbatim
    if (!page.has_more) break;
    pages += 1;
    if (pages >= MAX_PULL_PAGES) {
      status.getState().setPagesWarning(true);
      break;
    }
  }
  cache = staging; // atomic replace AFTER the full pull succeeded
  await persistCache();
  await storeCursor(cursor);
  if (settingsStaging) applySettingsRecord(settingsStaging);
  // Pending outbox work survives the resync â€” re-push it now.
  await flushOutbox();
}

// ---------------------------------------------------------------------------
// Push â€” flush the outbox in batches of 100.
// ---------------------------------------------------------------------------

function toWireMutation(item: OutboxItem): SyncMutation {
  const wire: SyncMutation = {
    entity_type: item.entity_type,
    action: item.action,
    entity_id: item.entity_id,
    payload: item.payload,
  };
  if (item.action !== "create" && typeof item.base_version === "number") {
    wire.base_version = item.base_version; // create NEVER carries base_version
  }
  return wire;
}

let flushing = false;

export async function flushOutbox(): Promise<void> {
  if (flushing) return;
  if (status.getState().conflictPending) return; // paused until resolved
  flushing = true;
  status.getState().markSyncing(true);
  try {
    while (true) {
      if (status.getState().conflictPending) return;
      const batch = await outbox.list(100);
      if (batch.length === 0) return;
      try {
        await api("/sync/push", {
          method: "POST",
          json: { mutations: batch.map(toWireMutation) },
        });
      } catch (error) {
        if (await handlePushFailure(batch, error)) continue; // re-push remainder
        return; // network / 5xx / conflict-paused â€” keep queue intact
      }
      for (const item of batch) await outbox.remove(item.id);
      status.getState().markSynced();
    }
  } finally {
    flushing = false;
    status.getState().markSyncing(false);
  }
}

/**
 * Returns true when the flush loop should CONTINUE with the remaining
 * mutations (quarantine path); conflicts pause the queue instead.
 */
async function handlePushFailure(batch: OutboxItem[], error: unknown): Promise<boolean> {
  if (error instanceof ApiError && error.status === 409 && error.code === "SYNC_CONFLICT") {
    // All-or-nothing: the whole batch failed. Surface the conflict (first
    // offending item per BE contract) and PAUSE the queue until resolved.
    const body = error.body as { server_record?: SyncRecord | null; client_version?: number | null };
    const item = batch[0];
    if (!item) return false;
    const conflict: ConflictInfo = {
      item,
      serverRecord: body.server_record ?? null,
      clientVersion: body.client_version ?? null,
      deletedElsewhere: body.server_record?.is_deleted === true,
    };
    status.getState().raiseConflict(conflict);
    return false;
  }
  if (error instanceof ApiError && error.status === 400 && error.code === "INVALID_SYNC_MUTATION") {
    await quarantineInvalidMutation(batch, error);
    return true; // re-push the remaining valid mutations
  }
  return false; // network / 503 / 401 â€” retryable later, queue intact
}

/**
 * Identify the rejected mutation: prefer the BE's element mapping
 * (`field: "mutations[37]"`-style), else fall back to per-item pushes â€”
 * each valid mutation applies on its own (atomic), invalid ones are
 * quarantined (dropped + surfaced), never re-sent unmodified.
 */
async function quarantineInvalidMutation(
  batch: OutboxItem[],
  error: ApiError,
): Promise<void> {
  const field = error.field ?? (typeof error.body?.field === "string" ? error.body.field : null);
  const indexMatch = field?.match(/mutations\[(\d+)\]/);
  if (indexMatch) {
    const index = Number(indexMatch[1]);
    const item = batch[index];
    if (item) await quarantine(item, error.body?.detail);
    return;
  }
  for (const item of batch) {
    try {
      await api("/sync/push", { method: "POST", json: { mutations: [toWireMutation(item)] } });
      await outbox.remove(item.id);
      status.getState().markSynced();
    } catch (itemError) {
      if (
        itemError instanceof ApiError &&
        itemError.status === 400 &&
        itemError.code === "INVALID_SYNC_MUTATION"
      ) {
        await quarantine(item, itemError.body?.detail);
        continue;
      }
      if (
        itemError instanceof ApiError &&
        itemError.status === 409 &&
        itemError.code === "SYNC_CONFLICT"
      ) {
        await handlePushFailure([item], itemError); // pauses the queue
        return;
      }
      return; // network â€” remaining items stay queued
    }
  }
}

async function quarantine(item: OutboxItem, detail?: string): Promise<void> {
  await outbox.remove(item.id);
  status.getState().setLastQuarantined({
    entity_type: item.entity_type,
    entity_id: item.entity_id,
    detail,
  });
}

// ---------------------------------------------------------------------------
// Conflict resolution (ConflictResolverModal calls these).
// ---------------------------------------------------------------------------

function freshId(): string {
  return typeof crypto !== "undefined" && crypto.randomUUID
    ? crypto.randomUUID()
    : `rh-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

/** Apply the server's row into the local cache (accept-cloud / discard). */
function applyServerRecordLocally(entityType: SyncEntityType, record: SyncRecord): void {
  if (entityType === "settings") {
    if (!record.is_deleted) applySettingsRecord(record);
    return;
  }
  const kind = entityType === "conversation" ? "conversations" : "highlights";
  applyRecordToCache(kind, record); // tombstones delete the local row
  void persistCache();
}

/**
 * "Keep Local Changes": re-push the SAME payload with the server's current
 * version as base (forced override with a bumped version). A create that
 * collided with an existing row is re-queued as a create with a fresh id.
 */
export async function resolveKeepLocal(): Promise<void> {
  const conflict = status.getState().conflict;
  if (!conflict) return;
  const { item, serverRecord } = conflict;
  await outbox.remove(item.id);
  if (item.action === "create" || conflict.deletedElsewhere) {
    await outbox.enqueue({
      entity_type: item.entity_type,
      action: "create",
      entity_id: freshId(),
      payload: item.payload,
    });
  } else {
    await outbox.enqueue({
      entity_type: item.entity_type,
      action: "update",
      entity_id: item.entity_id,
      base_version: serverRecord?.version ?? item.base_version,
      payload: item.payload,
    });
  }
  status.getState().clearConflict();
  await flushOutbox();
}

/** "Accept Cloud Version": overwrite the local copy with `server_record`. */
export async function resolveAcceptCloud(): Promise<void> {
  const conflict = status.getState().conflict;
  if (!conflict) return;
  await outbox.remove(conflict.item.id);
  if (conflict.serverRecord) {
    applyServerRecordLocally(conflict.item.entity_type, conflict.serverRecord);
  }
  status.getState().clearConflict();
  await flushOutbox();
}

/**
 * Tombstone-aware default: the row was deleted elsewhere â€” drop the local
 * edit AND the local row; never silently resurrect it.
 */
export async function resolveDiscardLocal(): Promise<void> {
  const conflict = status.getState().conflict;
  if (!conflict) return;
  await outbox.remove(conflict.item.id);
  if (conflict.item.entity_type !== "settings") {
    // Remove the local row too — the deleted record is never resurrected.
    applyServerRecordLocally(conflict.item.entity_type, {
      id: conflict.item.entity_id,
      version: conflict.serverRecord?.version ?? 0,
      is_deleted: true,
      updated_at: "",
      payload: {},
    });
  }
  status.getState().clearConflict();
  await flushOutbox();
}

/** Tombstone-aware "Recreate on server": fresh-id create from the payload. */
export async function resolveRecreateOnServer(): Promise<void> {
  const conflict = status.getState().conflict;
  if (!conflict) return;
  const { item } = conflict;
  await outbox.remove(item.id);
  await outbox.enqueue({
    entity_type: item.entity_type,
    action: "create",
    entity_id: freshId(),
    payload: item.payload,
  });
  status.getState().clearConflict();
  await flushOutbox();
}

/**
 * Settings per-field resolution: `resolved` maps each changed field to the
 * chosen value (keep-mine / keep-theirs per field). The merged object is
 * re-pushed with the server's current version.
 */
export async function resolveSettingsMerge(resolved: Record<string, unknown>): Promise<void> {
  const conflict = status.getState().conflict;
  if (!conflict) return;
  const { item, serverRecord } = conflict;
  await outbox.remove(item.id);
  const serverPayload = (serverRecord?.payload ?? {}) as Record<string, unknown>;
  const merged = { ...serverPayload, ...resolved, version: serverRecord?.version };
  if (serverRecord) applyServerRecordLocally("settings", { ...serverRecord, payload: merged });
  await outbox.enqueue({
    entity_type: "settings",
    action: "update",
    entity_id: item.entity_id,
    base_version: serverRecord?.version ?? item.base_version,
    payload: merged,
  });
  status.getState().clearConflict();
  await flushOutbox();
}

// ---------------------------------------------------------------------------
// Engine bootstrap â€” single-writer leader runs pull/flush cycles.
// ---------------------------------------------------------------------------

async function runLeaderCycle(): Promise<void> {
  await pullChanges();
  await flushOutbox();
}

/**
 * Attach the sync engine to this surface. Returns a dispose function.
 * Safe to call from every context: followers never pull/flush (ADR-16).
 */
export function initSyncEngine(): () => void {
  // Mirror the network monitor into the status store (offline banner).
  const unsubNetwork = useNetworkStore.subscribe((state) => {
    if (state.online !== status.getState().isOnline) status.getState().setOnline(state.online);
  });
  // Keep the pending-changes indicator in step with the outbox.
  const unsubOutbox = outbox.onOutboxCountChange((count) => status.getState().setOutboxCount(count));

  let leader: SyncLeaderHandle | null = null;
  const onOnline = (): void => {
    if (leader?.isLeader()) void runLeaderCycle(); // auto-flush + pull on reconnect
  };
  window.addEventListener("online", onOnline);
  window.addEventListener("offline", onOnline);

  leader = electSyncLeader(() => {
    void runLeaderCycle(); // boot cycle â€” the leader only
  });

  return () => {
    window.removeEventListener("online", onOnline);
    window.removeEventListener("offline", onOnline);
    unsubNetwork();
    unsubOutbox();
    leader?.dispose();
  };
}

// Test helper â€” reset module state between tests.
export function __resetSyncClientForTests(): void {
  cache = { conversations: {}, highlights: {} };
  dirtyFields.clear();
  deferredRecords.clear();
}
