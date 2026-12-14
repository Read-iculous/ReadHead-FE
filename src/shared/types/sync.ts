/**
 * Sync contracts (FE-18) — Feature J (`FR-SYN-01~08`), ADR-07, ADR-13.
 * Shapes mirror BE contract §2.7. The `next_cursor` is an OPAQUE server
 * string: the client stores and echoes it verbatim and NEVER parses,
 * decodes, constructs or repairs it (cursor format is backend-owned).
 */

export type SyncEntityType = "conversation" | "highlight" | "settings";
export type SyncAction = "create" | "update" | "delete";

/**
 * Wire mutation for `POST /sync/push`. `create` mutations carry NO
 * `base_version` (the field must be omitted entirely — sending a non-null
 * one is rejected with `400 INVALID_SYNC_MUTATION`); the server assigns
 * `version: 1` on accept. Only `update`/`delete` validate the base version.
 */
export interface SyncMutation {
  entity_type: SyncEntityType;
  action: SyncAction;
  entity_id: string;
  /** Omitted entirely for `create` (never null). */
  base_version?: number;
  payload: unknown;
}

/** A queued mutation in the IndexedDB outbox (`sync_outbox`). */
export interface OutboxItem extends SyncMutation {
  /** Auto-incremented IndexedDB key — preserves enqueue order (FIFO flush). */
  id: number;
  queued_at: number;
}

/**
 * One synced record row from `/sync/pull` (contract §10: the row IS the flat
 * entity — conversations carry title/page_url/…, highlights carry
 * highlighted_text/color/…, settings carries its own columns; there is NO
 * `{payload}` wrapper). `is_deleted: true` marks a tombstone — the client
 * removes the local row immediately.
 */
export interface SyncRecord {
  id: string;
  version: number;
  is_deleted: boolean;
  updated_at: string;
  [entityField: string]: unknown;
}

export interface SyncPullResponse {
  updated_conversations: SyncRecord[];
  updated_highlights: SyncRecord[];
  /** Contract §10: ONE settings object or null — never an array. */
  updated_settings: SyncRecord | null;
  /** Opaque — echoed verbatim on the next pull; null when no history. */
  next_cursor: string | null;
  has_more: boolean;
  total_items_in_page: number;
}

/** `409 SYNC_CONFLICT` body — `server_record.is_deleted` ⇒ deleted elsewhere. */
export interface SyncConflictBody {
  code: "SYNC_CONFLICT";
  server_record: SyncRecord | null;
  client_version: number | null;
  detail?: string;
}

/**
 * Conflict surfaced to `ConflictResolverModal` (queue paused until resolved).
 */
export interface ConflictInfo {
  /** The outbox item that failed (still in the queue, first position). */
  item: OutboxItem;
  serverRecord: SyncRecord | null;
  clientVersion: number | null;
  /** True when the row was tombstoned (or a create hit an existing row). */
  deletedElsewhere: boolean;
}

/** Local synced cache row types (conversations/highlights keyed by id). */
export interface SyncedConversation {
  id: string;
  version: number;
  title: string | null;
  page_url: string | null;
  page_title: string | null;
  updated_at: string;
}

export interface SyncedHighlight {
  id: string;
  version: number;
  page_url: string | null;
  highlighted_text: string;
  user_note: string | null;
  /** "yellow" | "green" | "blue" | "pink" (FE-19 consumes the palette). */
  color: string | null;
  updated_at: string;
}

export interface SyncCache {
  conversations: Record<string, SyncedConversation>;
  highlights: Record<string, SyncedHighlight>;
}
