/**
 * Highlight anchor persistence (FE-19).
 *
 * The BE stores only `highlighted_text` — re-attachment context (≤32 chars
 * before/after) lives client-side, per page, under
 * `readhead_highlight_anchor.<hash(page_url)>` (same key discipline as the
 * FE-17 draft store). Another device's highlights still re-hydrate: they
 * fall back to snippet-only matching with a lower disambiguation score.
 */
import { pageIdentityKey } from "@/shared/services/pageIdentity";
import { getStorageAdapter } from "@/shared/services/storageAdapter";
import type { HighlightAnchor } from "./HighlightManager";

function anchorKey(pageUrl: string): string {
  // F11-C9: hash page IDENTITY (fragment stripped) — mirrors draftKeyFor.
  pageUrl = pageIdentityKey(pageUrl);
  // FNV-1a 32-bit — mirrors draftRecoveryService.hashPageUrl.
  let hash = 0x811c9dc5;
  for (let i = 0; i < pageUrl.length; i += 1) {
    hash ^= pageUrl.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return `readhead_highlight_anchor.${(hash >>> 0).toString(16).padStart(8, "0")}`;
}

/** Load this page's stored anchors (id → context anchor). */
export async function loadAnchors(pageUrl: string): Promise<Record<string, HighlightAnchor>> {
  try {
    const stored = await getStorageAdapter().get<Record<string, HighlightAnchor>>(
      anchorKey(pageUrl),
    );
    return stored ?? {};
  } catch {
    return {}; // storage failure must never block re-hydration
  }
}

/** Upsert one anchor (called right after a successful create). */
export async function saveAnchor(
  pageUrl: string,
  anchor: HighlightAnchor,
): Promise<void> {
  try {
    const all = await loadAnchors(pageUrl);
    all[anchor.id] = anchor;
    await getStorageAdapter().set(anchorKey(pageUrl), all);
  } catch {
    // Non-fatal — snippet-only matching still works next visit.
  }
}

/** Drop anchors of highlights that no longer exist on the server. */
export async function pruneAnchors(
  pageUrl: string,
  keepIds: Set<string>,
): Promise<void> {
  try {
    const all = await loadAnchors(pageUrl);
    const kept = Object.fromEntries(
      Object.entries(all).filter(([id]) => keepIds.has(id)),
    );
    if (Object.keys(kept).length !== Object.keys(all).length) {
      await getStorageAdapter().set(anchorKey(pageUrl), kept);
    }
  } catch {
    // ignore
  }
}

/** Purge (FR-ACC-04 / logout handover) — wipe every page's anchors. */
export async function clearAllAnchors(): Promise<void> {
  try {
    await getStorageAdapter().remove(anchorKey(location.href));
  } catch {
    // ignore
  }
}
