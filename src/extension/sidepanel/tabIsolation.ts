/**
 * Tab Isolation Coordinator (FE-11) — ADR-12.
 *
 * Every tab carries its own client-generated `reading_session_id`. The Side
 * Panel re-keys its timeline on that id (`key={reading_session_id}` in
 * SidePanelApp), so switching tabs tears down and rebuilds the chat view
 * while the panel-level stream controller (ADR-15, FE-12) keeps running —
 * re-keying never aborts a stream and never touches non-view state.
 *
 * Session storage note (spec deviation, documented): ADR-12's "UUIDv4 in
 * tab sessionStorage" is not reachable from a panel document (the tab's
 * sessionStorage belongs to the host page origin and has no chrome API).
 * The registry therefore lives in `chrome.storage.session` keyed by tabId —
 * identical lifetime semantics (dies with the browser session and on tab
 * close via `handleTabRemoved`), readable from every extension context.
 *
 * Rapid-switch races are guarded by a monotonic requestId: an activation
 * whose async session lookup completes AFTER a newer activation is dropped
 * and never overwrites the view (FE-10 AC "stale tab context" guard).
 */
import type { UUID } from "@/shared/types/api";
import { pageIdentityKey } from "@/shared/services/pageIdentity";
import {
  getStorageAdapter,
  type KvStorage,
} from "@/shared/services/storageAdapter";
import { getOrCreateTabSessionId, tabSessionKey } from "@/shared/services/tabSession";

export interface TabView {
  tabId: number;
  /** Monotonic guard id that produced this view — diagnostics only. */
  requestId: number;
  readingSessionId: UUID;
  pageUrl: string;
  pageTitle: string | null;
  /**
   * False → the panel renders the welcome view with quick-start pills.
   * Real history loading arrives with FE-12 (timeline) / FE-27 (viewer);
   * the core coordinator always starts with an empty timeline.
   */
  hasHistory: boolean;
}

export interface TabIsolationOptions {
  storage?: KvStorage;
  uuid?: () => UUID;
  onActivate?: (view: TabView) => void;
}

export class TabIsolationCoordinator {
  private readonly storage: KvStorage;
  private readonly uuid: () => UUID;
  private readonly onActivate: (view: TabView) => void;

  private requestId = 0;
  private current: TabView | null = null;

  constructor(options: TabIsolationOptions = {}) {
    this.storage = options.storage ?? getStorageAdapter();
    this.uuid = options.uuid ?? (() => crypto.randomUUID());
    this.onActivate = options.onActivate ?? (() => undefined);
  }

  get view(): TabView | null {
    return this.current;
  }

  private sessionKey(tabId: number): string {
    return tabSessionKey(tabId);
  }

  /**
   * Switch the panel to a tab. Safe to call for every broadcast — the
   * requestId guard makes stale completions no-ops. Resolves with the view
   * that WON, or null when this activation was stale.
   */
  async activate(
    tabId: number,
    rawPageUrl: string,
    pageTitle: string | null,
  ): Promise<TabView | null> {
    const requestId = ++this.requestId;

    // Async session lookup is where races happen — anything completing
    // after a newer activate() call must not touch the view.
    const sessionId = await this.getOrCreateSessionId(tabId);
    if (requestId !== this.requestId) return null;

    // F11-C9: every panel-side consumer of view.pageUrl (stream payload,
    // conversation resumption lookup, composer draft key) keys on page
    // IDENTITY — chrome.tabs hands us the raw href including any fragment.
    const pageUrl = pageIdentityKey(rawPageUrl);
    const view: TabView = {
      tabId,
      requestId,
      readingSessionId: sessionId,
      pageUrl,
      pageTitle,
      hasHistory: false, // FE-12/FE-27 load real history here
    };
    this.current = view;
    this.onActivate(view);
    return view;
  }

  /**
   * HeaderBar "clear conversation": drops the tab's session id and
   * re-activates the same tab with a fresh one (clean timeline re-key).
   */
  async clearConversation(): Promise<TabView | null> {
    if (!this.current) return null;
    const { tabId, pageUrl, pageTitle } = this.current;
    await this.storage.remove(this.sessionKey(tabId));
    return this.activate(tabId, pageUrl, pageTitle);
  }

  /** Tab closed → its session id dies with it (storage.session hygiene). */
  async handleTabRemoved(tabId: number): Promise<void> {
    await this.storage.remove(this.sessionKey(tabId));
    if (this.current?.tabId === tabId) this.current = null;
  }

  private async getOrCreateSessionId(tabId: number): Promise<UUID> {
    // Shared registry (FE-33): the content-script quick-action runner
    // resolves the SAME id through `getOrCreateTabSessionId`.
    return getOrCreateTabSessionId(this.storage, tabId, this.uuid);
  }
}
