/**
 * Highlight REST service (FE-19) — thin wrapper over the three
 * `/reading/highlights` endpoints (BE contract §2.6).
 *
 * Discipline (ADR-07 + FE-19 spec):
 *  - **Creation is NEVER queued offline**: it is an explicit user action
 *    that must be server-confirmed (201) before any `<mark>` is applied —
 *    an offline tap fails with a toast and no phantom highlight.
 *  - **Edits/deletes while offline ARE queued** as `/sync/push` mutations
 *    (`entity_type: "highlight"`) — that is exactly what the FE-18 outbox
 *    exists for (version-aware offline edits); the FE-18 conflict modal
 *    resolves any 409 against fresh server state.
 *  - `404 HIGHLIGHT_NOT_FOUND` (deleted on another device) → the caller
 *    removes the local `<mark>` + record immediately (never a stuck popover).
 */
import { ApiError, api } from "./apiClient";
import { enqueue } from "./outboxQueue";
import type { SyncMutation } from "@/shared/types/sync";
import type {
  HighlightColor,
  HighlightCreateRequest,
  HighlightItem,
  HighlightUpdateRequest,
} from "@/shared/types/highlights";
import {
  HighlightLimitError,
  HighlightOfflineError,
} from "@/shared/types/highlights";

/**
 * F02-C8 outbox relay (2026-12-15): the outbox IndexedDB (`readhead_sync`)
 * is ORIGIN-partitioned — a content script (http(s) origin) and the panel
 * sync-leader (chrome-extension://) hold SEPARATE databases, so a direct
 * enqueue from the content script is invisible to the single-writer leader
 * (ADR-16) FOREVER. Content scripts relay the mutation through the service
 * worker (extension origin, `SYNC_ENQUEUE`); the panel/popup and the web
 * portal (own engine) enqueue directly.
 */
function isContentScriptContext(): boolean {
  return (
    typeof chrome !== "undefined" &&
    Boolean(chrome.runtime?.id) &&
    typeof window !== "undefined" &&
    /^https?:$/.test(window.location.protocol)
  );
}

async function queueMutation(mutation: SyncMutation): Promise<void> {
  if (isContentScriptContext()) {
    const res = (await chrome.runtime.sendMessage({
      type: "SYNC_ENQUEUE",
      mutation,
    })) as { ok?: boolean; error?: string } | undefined;
    if (!res?.ok) throw new Error(res?.error ?? "SYNC_ENQUEUE rejected");
    return;
  }
  await enqueue(mutation);
}

interface PageData<T> {
  items: T[];
  total: number;
  page: number;
  page_size: number;
  total_pages: number;
}

export interface HighlightPage {
  items: HighlightItem[];
  /** Server-side count of highlights on this page (drives the 200-cap UI). */
  total: number;
}

/** GET /reading/highlights?page_url=… — walks all pages (≤ 200 total). */
export async function listHighlights(pageUrl: string): Promise<HighlightPage> {
  const items: HighlightItem[] = [];
  let page = 1;
  let total: number;
  while (true) {
    const data = await api<PageData<HighlightItem>>("/reading/highlights", {
      query: { page, page_size: 100, page_url: pageUrl },
    });
    items.push(...(data.items ?? []));
    total = data.total ?? items.length;
    if (page >= (data.total_pages ?? 1)) break;
    page += 1;
  }
  return { items: items.filter((item) => !item.is_deleted), total };
}

/**
 * POST /reading/highlights — creation is server-confirmed only. OFFLINE the
 * call FAILS LOUDLY (`HighlightOfflineError`) — creation is never queued
 * (ADR-07). A 422 on the `page_url` field is the 200-per-page limit →
 * `HighlightLimitError`.
 */
export async function createHighlight(
  request: HighlightCreateRequest,
): Promise<HighlightItem> {
  if (typeof navigator !== "undefined" && !navigator.onLine) {
    throw new HighlightOfflineError();
  }
  try {
    return await api<HighlightItem>("/reading/highlights", { method: "POST", json: request });
  } catch (error) {
    if (
      error instanceof ApiError &&
      error.status === 422 &&
      (error.field === "page_url" || error.body?.field === "page_url")
    ) {
      throw new HighlightLimitError();
    }
    throw error;
  }
}

/**
 * PATCH /reading/highlights/{id} — optimistic edit. While offline the edit
 * is QUEUED as a sync mutation and the optimistic local state stands; the
 * outbox flush (and conflict modal, if needed) reconciles on reconnect.
 */
export async function updateHighlight(
  id: string,
  update: HighlightUpdateRequest,
  baseVersion: number,
): Promise<HighlightItem | null> {
  if (typeof navigator !== "undefined" && !navigator.onLine) {
    await queueMutation({
      entity_type: "highlight",
      action: "update",
      entity_id: id,
      base_version: baseVersion,
      payload: update,
    });
    return null; // queued, not server-confirmed — optimistic UI stands
  }
  try {
    return await api<HighlightItem>(`/reading/highlights/${id}`, {
      method: "PATCH",
      json: update,
    });
  } catch (error) {
    // Offline race (the online flag may lag): fall back to the outbox.
    if (!(error instanceof ApiError)) {
      await queueMutation({
        entity_type: "highlight",
        action: "update",
        entity_id: id,
        base_version: baseVersion,
        payload: update,
      }).catch(() => undefined);
      return null;
    }
    throw error; // 404 / 409 / 422 → caller maps to UI states
  }
}

/** DELETE /reading/highlights/{id} — offline deletes queue as sync tombstones. */
export async function deleteHighlight(id: string, baseVersion: number): Promise<boolean> {
  if (typeof navigator !== "undefined" && !navigator.onLine) {
    await queueMutation({
      entity_type: "highlight",
      action: "delete",
      entity_id: id,
      base_version: baseVersion,
      payload: {},
    });
    return false; // queued tombstone — local removal already applied
  }
  try {
    await api(`/reading/highlights/${id}`, { method: "DELETE" });
    return true;
  } catch (error) {
    if (!(error instanceof ApiError)) {
      await queueMutation({
        entity_type: "highlight",
        action: "delete",
        entity_id: id,
        base_version: baseVersion,
        payload: {},
      }).catch(() => undefined);
      return false;
    }
    throw error;
  }
}

/** Is this error the cross-device tombstone case (404 HIGHLIGHT_NOT_FOUND)? */
export function isHighlightGone(error: unknown): boolean {
  return (
    error instanceof ApiError &&
    error.status === 404 &&
    (error.code === "HIGHLIGHT_NOT_FOUND" || error.code === "NOT_FOUND")
  );
}

/** Is this error the version-aware sync conflict (defensive REST 409)? */
export function isHighlightSyncConflict(error: unknown): boolean {
  return error instanceof ApiError && error.status === 409 && error.code === "SYNC_CONFLICT";
}

/** Server record attached to a 409 SYNC_CONFLICT body (may be absent). */
export function conflictServerRecord(error: ApiError): HighlightItem | null {
  const record = (error.body as { server_record?: HighlightItem | null }).server_record;
  return record ?? null;
}

export type { HighlightColor };
