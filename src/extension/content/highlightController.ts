/**
 * Highlight feature controller (FE-19) — glues HighlightManager (DOM engine),
 * highlightService (REST + outbox), the popover, the in-page toast and the
 * dynamic re-hydration observer together. Owns the full lifecycle:
 *
 *  - boot: auth-gated `GET /reading/highlights?page_url=…` + re-hydration
 *  - creation: bubble "Highlight" chip → POST (NEVER queued offline, ADR-07 —
 *    an explicit user action must be server-confirmed; failure never leaves
 *    a phantom `<mark>`)
 *  - edits/deletes: optimistic PATCH/DELETE; OFFLINE edits/deletes ARE queued
 *    as /sync/push mutations (FE-18 outbox) — creation is not
 *  - `404 HIGHLIGHT_NOT_FOUND` (deleted on another device) → local mark +
 *    record removed immediately (never a stuck popover)
 *  - dynamic re-hydration: container MutationObserver, 300ms debounce
 *  - SPA navigation: full teardown + refetch for the new URL
 */
import {
  createHighlight,
  deleteHighlight,
  isHighlightGone,
  listHighlights,
  updateHighlight,
} from "@/shared/services/highlightService";
import { currentIdentity } from "@/shared/services/identity";
import { pageIdentityKey } from "@/shared/services/pageIdentity";
import { getStorageAdapter, STORAGE_KEYS } from "@/shared/services/storageAdapter";
import {
  HighlightLimitError,
  HighlightOfflineError,
  MAX_HIGHLIGHTS_PER_PAGE,
  type HighlightColor,
  type HighlightItem,
} from "@/shared/types/highlights";
import {
  HighlightManager,
  type HighlightAnchor,
} from "./HighlightManager";
import { clearAllAnchors, loadAnchors, pruneAnchors, saveAnchor } from "./highlightAnchorStore";
import { mountContentToast } from "./contentToast";
import { translate } from "@/shared/i18n";
import { mountHighlightPopover } from "./HighlightPopover";

export interface HighlightFeatureHandle {
  /** The live DOM engine (tests / teardown). */
  manager: HighlightManager;
  /** Bubble-chip creation entry point. */
  createFromSelection: (text: string, range: Range | null) => Promise<void>;
  /** Re-apply every record to the (possibly mutated) DOM. */
  applyAll: () => void;
  /** SPA URL change — drop marks + refetch for the new page. */
  resetForNavigation: (url: string) => Promise<void>;
  /** Master switch OFF — pristine host DOM, records kept for re-enable. */
  teardownVisuals: () => void;
  /** Master switch ON / domain unblock — re-apply + resume observing. */
  reactivate: () => void;
  /** Full purge (FR-ACC-04). */
  purge: () => Promise<void>;
}

async function readPrivacyMode(): Promise<boolean> {
  try {
    const cached = await getStorageAdapter().get<{ privacy_mode_enabled?: boolean }>(
      STORAGE_KEYS.settings,
    );
    return cached?.privacy_mode_enabled ?? false;
  } catch {
    return false;
  }
}

export function initHighlightFeature(shadow: ShadowRoot): HighlightFeatureHandle {
  const manager = new HighlightManager(document);
  const popover = mountHighlightPopover(shadow);
  const toast = mountContentToast(shadow);

  const records = new Map<string, HighlightItem>();
  let anchors: Record<string, HighlightAnchor> = {};
  let pageTotal = 0;
  let stopObserver: (() => void) | null = null;
  /** The popover's open highlight id (click-delegation + optimistic edits). */
  let openId: string | null = null;

  // -------------------------------------------------------------------------
  // Re-hydration
  // -------------------------------------------------------------------------

  function applyAll(): void {
    for (const item of records.values()) {
      manager.applyHighlight(item, anchors[item.id] ?? null);
    }
  }

  function startObserver(): void {
    if (stopObserver) return;
    stopObserver = manager.startRehydrationObserver(() => {
      // Late ads / lazy content shift coordinates — re-attach markers.
      applyAll();
      // The open popover's mark may have been re-created; hide if orphaned.
      if (openId && manager.getMarks(openId).length === 0) {
        openId = null;
        popover.hide();
      }
    });
  }

  function stopObserving(): void {
    stopObserver?.();
    stopObserver = null;
  }

  async function fetchAndApply(): Promise<void> {
    const identity = await currentIdentity();
    if (!identity) return; // signed out — no highlights surface
    try {
      const { items, total } = await listHighlights(pageKey());
      records.clear();
      for (const item of items) records.set(item.id, item);
      pageTotal = total;
      anchors = await loadAnchors(pageKey());
      applyAll();
      await pruneAnchors(
        pageKey(),
        new Set(records.keys()),
      );
      startObserver();
    } catch (error) {
      // History fetch failure is non-blocking: the page stays usable.
      console.warn("[ReadHead] highlight re-hydration failed", error);
    }
  }

  // -------------------------------------------------------------------------
  // Creation (bubble chip)
  // -------------------------------------------------------------------------

  /**
   * F11-C9 (owner decision 2026-12-14): a URL's hash/fragment is NOT page
   * identity — see `pageIdentity.ts`. Query string stays identity (BE
   * exact-match keeps `?utm=x` a different page).
   */
  function pageKey(): string {
    return pageIdentityKey(location.href);
  }

  async function createFromSelection(text: string, range: Range | null): Promise<void> {
    if (!range || range.collapsed) return; // stale selection — nothing to mark
    if (typeof navigator !== "undefined" && !navigator.onLine) {
      // Explicit user action that must be server-confirmed (ADR-07) — the
      // creation is NEVER queued; no phantom highlight is left behind.
      toast.show(translate("extension.highlight.offlineCreate"), "error");
      return;
    }
    if (pageTotal >= MAX_HIGHLIGHTS_PER_PAGE) {
      toast.show(translate("extension.highlight.limitPerPage", { max: MAX_HIGHLIGHTS_PER_PAGE }), "error");
      return;
    }
    try {
      const created = await createHighlight({
        page_url: pageKey(),
        highlighted_text: text,
      });
      const mark = manager.applyMark(created.id, range, created.color);
      if (mark) {
        const anchor = manager.captureAnchor(created.id, range);
        anchors[created.id] = anchor;
        void saveAnchor(pageKey(), anchor);
      }
      records.set(created.id, created);
      pageTotal += 1;
      startObserver();
      if (mark) showPopoverFor(created, false);
    } catch (error) {
      if (error instanceof HighlightOfflineError) {
        toast.show(error.message, "error");
        return;
      }
      if (error instanceof HighlightLimitError) {
        toast.show(error.message, "error");
        return;
      }
      console.warn("[ReadHead] highlight create failed", error);
      toast.show(translate("extension.highlight.saveFailed"), "error");
    }
  }

  // -------------------------------------------------------------------------
  // Popover + optimistic edits
  // -------------------------------------------------------------------------

  function showPopoverFor(item: HighlightItem, missing: boolean): void {
    openId = item.id;
    void readPrivacyMode().then((privacyMode) => {
      const mark = document.querySelector<HTMLElement>(`mark[data-highlight-id="${item.id}"]`);
      popover.show(
        {
          item,
          remaining: Math.max(0, MAX_HIGHLIGHTS_PER_PAGE - pageTotal),
          privacyMode,
          missing: missing || manager.isMissing(item.id),
          anchorRect: mark ? mark.getBoundingClientRect() : null,
        },
        {
          onColorChange: (color) => void handleColorChange(item.id, color),
          onNoteSave: (note) => handleNoteSave(item.id, note),
          onDelete: () => void handleDelete(item.id),
          onDismiss: () => {
            openId = null;
            popover.hide();
          },
        },
      );
    });
  }

  /**
   * Click delegation — open the popover on any host-page mark click.
   * Marks live in the HOST DOM (not the overlay), so this runs after the
   * outside-dismiss below: a mark click dismisses then reopens on the
   * clicked highlight (net effect: switches the popover to that mark).
   */
  function handleMarkClick(event: MouseEvent): void {
    const target = event.target as Element | null;
    if (!target || typeof target.closest !== "function") return;
    if (target.closest("readhead-overlay-root")) return; // our own UI
    const mark = target.closest<HTMLElement>("mark.readhead-highlight");
    const id = mark?.dataset.highlightId;
    if (!id) return;
    event.preventDefault();
    event.stopPropagation();
    const item = records.get(id);
    if (item) showPopoverFor(item, false);
  }

  /**
   * Outside-dismiss (user report 2026-12-16): the popover used to stay open
   * forever after typing a note — only Escape closed it, and even Escape died
   * once the focus had moved to the page body. Any pointerdown OUTSIDE our
   * overlay UI closes the popover; the pending note is flushed by the
   * popover's unmount flush (F-NOTE-1 machinery).
   */
  function handleOutsidePointerDown(event: PointerEvent): void {
    if (!openId) return;
    const target = event.target;
    if (target instanceof Element && target.closest("readhead-overlay-root")) return;
    openId = null;
    popover.hide();
  }

  async function applyEdit(id: string, patch: { user_note?: string | null; color?: HighlightColor }): Promise<void> {
    const current = records.get(id);
    if (!current) return;
    // Optimistic: instant visual change, reconciled with the response.
    const optimistic: HighlightItem = { ...current, ...patch };
    records.set(id, optimistic);
    if (patch.color) manager.setColor(id, patch.color);
    if (openId === id) popover.updateItem(optimistic);
    try {
      const updated = await updateHighlight(id, patch, current.version);
      if (updated) {
        records.set(id, updated);
        if (openId === id) popover.updateItem(updated);
      } else {
        // Queued offline (outbox) — optimistic state stands until the flush.
        toast.show(translate("extension.highlight.savedOffline"), "info");
      }
    } catch (error) {
      if (isHighlightGone(error)) {
        // Tombstoned on another device — remove mark + record immediately.
        manager.removeHighlight(id);
        records.delete(id);
        if (openId === id) {
          openId = null;
          popover.hide();
        }
        toast.show(translate("extension.highlight.deletedElsewhere"), "info");
        return;
      }
      console.warn("[ReadHead] highlight edit failed", error);
      toast.show(translate("extension.highlight.updateFailed"), "error");
    }
  }

  const handleColorChange = (id: string, color: HighlightColor): void => {
    void applyEdit(id, { color });
  };

  const handleNoteSave = (id: string, note: string): Promise<void> =>
    applyEdit(id, { user_note: note.trim() === "" ? null : note });

  async function handleDelete(id: string): Promise<void> {
    const current = records.get(id);
    if (!current) return;
    // Visual de-highlight first: pristine text restored, no stuck popover.
    manager.removeHighlight(id);
    records.delete(id);
    if (openId === id) {
      openId = null;
      popover.hide();
    }
    try {
      await deleteHighlight(id, current.version);
    } catch (error) {
      if (isHighlightGone(error)) return; // already gone — nothing to report
      console.warn("[ReadHead] highlight delete failed", error);
      toast.show(translate("extension.highlight.deleteFailed"), "error");
    }
  }

  // -------------------------------------------------------------------------
  // Lifecycle
  // -------------------------------------------------------------------------

  document.addEventListener("click", handleMarkClick, true);
  document.addEventListener("pointerdown", handleOutsidePointerDown, true);
  void fetchAndApply();

  return {
    manager,
    createFromSelection,
    applyAll,
    async resetForNavigation() {
      // By the time the SPA interceptor fires, location.href is already the
      // NEW url — fetch + anchors re-read live state.
      manager.removeAll();
      records.clear();
      pageTotal = 0;
      popover.hide();
      openId = null;
      void fetchAndApply();
    },
    teardownVisuals() {
      manager.removeAll();
      popover.hide();
      openId = null;
      stopObserving();
    },
    reactivate() {
      applyAll();
      startObserver();
    },
    async purge() {
      manager.removeAll();
      records.clear();
      pageTotal = 0;
      popover.hide();
      openId = null;
      stopObserving();
      await clearAllAnchors();
    },
  };
}
