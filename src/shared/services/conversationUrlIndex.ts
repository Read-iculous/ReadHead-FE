/**
 * Conversation URL index (FE-35, Spec v2 §4.1) — the LOCAL
 * `page_url → conversation_id` directory that makes session-per-URL
 * resumption possible ("kiểu Chrome history").
 *
 * Whenever a turn's SSE `start` event mints/adopts a conversation for a
 * page, the URL is remembered here. When the user later REOPENS the same
 * URL (new tab, reopened browser, another day), the chat surface looks the
 * URL up and AUTO-REBINDS the tab's fresh reading session to the old
 * conversation (`POST /ai/conversations/{id}/bind`) — the conversation
 * continues without losing turns.
 *
 * Storage discipline:
 *  - PER PROFILE (`readhead.convindex.<userId>`): an account switch must
 *    never leak user A's URL→conversation map into user B's resumption
 *    (the session purge protocol clears the prefix).
 *  - LRU-capped at MAX_ENTRIES by `updatedAt` (oldest dropped) — the index
 *    is a convenience cache, never a data store; the authoritative history
 *    lives on the Web Portal (Quản lý Conversations, 5f).
 *  - URL identity is the page-identity key (`pageIdentityKey`: fragment
 *    stripped, query kept — F11-C9 owner decision 2026-12-14) and MUST
 *    match the `page_url` sent in the stream payload, so resumption works
 *    across fragment-only navigations. SPA navigation to a different
 *    path/query = new context.
 *  - Privacy Mode never touches the index (callers guard) — ephemeral
 *    turns leave no resumable trail (contract §2.4).
 */
import type { UUID } from "@/shared/types/api";
import { pageIdentityKey } from "@/shared/services/pageIdentity";
import { getStorageAdapter } from "@/shared/services/storageAdapter";

export const CONVERSATION_INDEX_PREFIX = "readhead.convindex.";

export const MAX_INDEX_ENTRIES = 200;

export interface ConversationIndexEntry {
  conversationId: UUID;
  updatedAt: number;
}

interface IndexRecord {
  entries: Record<string, ConversationIndexEntry>;
}

export function conversationIndexKey(userId: string): string {
  return `${CONVERSATION_INDEX_PREFIX}${userId}`;
}

function emptyRecord(): IndexRecord {
  return { entries: {} };
}

function isRecord(value: unknown): value is IndexRecord {
  if (!value || typeof value !== "object") return false;
  return typeof (value as IndexRecord).entries === "object" && (value as IndexRecord).entries !== null;
}

async function readIndex(userId: string): Promise<IndexRecord> {
  try {
    const record = await getStorageAdapter().get<IndexRecord>(conversationIndexKey(userId));
    return isRecord(record) ? record : emptyRecord();
  } catch {
    return emptyRecord();
  }
}

async function writeIndex(userId: string, record: IndexRecord): Promise<void> {
  try {
    await getStorageAdapter().set(conversationIndexKey(userId), record);
  } catch {
    // Best-effort cache — a failed write only costs one resumption.
  }
}

/** LRU trim: drop the oldest entries beyond the cap. */
function trimmed(record: IndexRecord): IndexRecord {
  const urlsWithTime = Object.entries(record.entries).map(([url, entry]) => ({ url, entry }));
  if (urlsWithTime.length <= MAX_INDEX_ENTRIES) return record;
  urlsWithTime.sort((a, b) => a.entry.updatedAt - b.entry.updatedAt);
  const dropped = new Set(urlsWithTime.slice(0, urlsWithTime.length - MAX_INDEX_ENTRIES).map((item) => item.url));
  const entries: Record<string, ConversationIndexEntry> = {};
  for (const [url, entry] of Object.entries(record.entries)) {
    if (!dropped.has(url)) entries[url] = entry;
  }
  return { entries };
}

/**
 * Remember (or refresh) the conversation bound to this page. F11-C9: the
 * index keys on page IDENTITY (no fragment) — a conversation started at
 * `…#section` resumes at `…` and vice-versa.
 */
export async function rememberConversationForUrl(
  userId: string,
  pageUrl: string,
  conversationId: UUID,
): Promise<void> {
  if (!userId || !pageUrl || !conversationId) return;
  const record = await readIndex(userId);
  record.entries[pageIdentityKey(pageUrl)] = { conversationId, updatedAt: Date.now() };
  await writeIndex(userId, trimmed(record));
}

/** Resolve the conversation previously bound to this URL (null = fresh). */
export async function lookupConversationForUrl(userId: string, pageUrl: string): Promise<UUID | null> {
  if (!userId || !pageUrl) return null;
  const record = await readIndex(userId);
  return record.entries[pageIdentityKey(pageUrl)]?.conversationId ?? null;
}

/**
 * Drop every URL entry pointing at a conversation (stale index after
 * `404 CONVERSATION_NOT_FOUND`, or explicit removal).
 */
export async function forgetConversation(userId: string, conversationId: string): Promise<void> {
  if (!userId || !conversationId) return;
  const record = await readIndex(userId);
  const entries = Object.fromEntries(
    Object.entries(record.entries).filter(([, entry]) => entry.conversationId !== conversationId),
  );
  await writeIndex(userId, { entries });
}

/** Full wipe (session purge protocol — account switch/logout). */
export async function clearConversationIndex(userId: string): Promise<void> {
  if (!userId) return;
  try {
    await getStorageAdapter().remove(conversationIndexKey(userId));
  } catch {
    // Best-effort.
  }
}
