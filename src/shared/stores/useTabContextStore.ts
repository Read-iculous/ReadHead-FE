/**
 * Active reading-tab context store (FE-05) — per-tab isolation (AGENTS.md
 * Rule 4): the Side Panel binds to exactly one tab; switching tabs replaces
 * the whole context, never merging between tabs.
 *
 * Persisted via the storage adapter (`readhead_tabcontext`) so surfaces
 * rehydrate after restarts/updates; the prompt draft survives extension
 * updates (draft-survival contract, FE-06/FE-17 consume this).
 */
import { create } from "zustand";
import type { ISODateTime, UUID } from "@/shared/types/api";
import { getStorageAdapter, STORAGE_KEYS } from "@/shared/services/storageAdapter";

export interface ArticleSnapshot {
  /** Extracted readable text (FE-06 message bus payload). */
  textContent: string;
  extractedAt: ISODateTime;
}

export interface TabContext {
  tabId: number | null;
  readingSessionId: UUID | null;
  pageUrl: string | null;
  pageTitle: string | null;
  article: ArticleSnapshot | null;
  /** Active text selection (floating menu dispatch target). */
  selection: string | null;
  /** Composer draft — persisted for draft survival. */
  draft: string;
}

/** Ephemeral fields are never persisted to disk. */
type PersistedTabContext = Omit<TabContext, "selection" | "draft">;

export interface TabContextState extends TabContext {
  setTabContext: (context: Partial<TabContext>) => void;
  setArticle: (article: ArticleSnapshot | null) => void;
  setSelection: (selection: string | null) => void;
  setDraft: (draft: string) => void;
  /**
   * FE-16: request the composer to focus + select a character range (the
   * sensitive-data modal's "Edit & Remove" action). `nonce` guarantees a
   * repeat request with the same range still re-triggers the effect.
   */
  requestComposerFocus: (range: { start: number; end: number }) => void;
  /** Ephemeral — never persisted. */
  composerFocus: { start: number; end: number; nonce: number } | null;
  /** Replace the whole context (tab switch) — partials never leak across tabs. */
  switchTab: (context: Partial<TabContext> & { tabId: number }) => void;
  /** Rehydrate persisted fields (boot/update). */
  hydrate: () => Promise<void>;
  clear: () => Promise<void>;
}

const INITIAL: TabContext = {
  tabId: null,
  readingSessionId: null,
  pageUrl: null,
  pageTitle: null,
  article: null,
  selection: null,
  draft: "",
};

export const useTabContextStore = create<TabContextState>()((set, get) => {
  const persist = (): void => {
    const state = get();
    const persisted: PersistedTabContext = {
      tabId: state.tabId,
      readingSessionId: state.readingSessionId,
      pageUrl: state.pageUrl,
      pageTitle: state.pageTitle,
      article: state.article,
      // FE-17: the draft is NOT persisted here anymore — the unified
      // draft-key scheme (draftRecoveryService, `draft_<hash(page_url)>`)
      // owns composer persistence (TTL/LRU/quota discipline).
    };
    void getStorageAdapter().set(STORAGE_KEYS.tabContext, persisted).catch(() => undefined);
  };

  return {
    ...INITIAL,

    setTabContext: (context) => {
      set(context);
      persist();
    },

    setArticle: (article) => {
      set({ article });
      persist();
    },

    setSelection: (selection) => set({ selection }),

    setDraft: (draft) => {
      set({ draft });
      persist();
    },

    composerFocus: null,
    requestComposerFocus: (range) => {
      set({ composerFocus: { ...range, nonce: Date.now() } });
    },

    switchTab: (context) => {
      set({ ...INITIAL, ...context });
      persist();
    },

    hydrate: async () => {
      const persisted = await getStorageAdapter().get<PersistedTabContext>(
        STORAGE_KEYS.tabContext,
      );
      if (persisted) set({ ...INITIAL, ...persisted, selection: null });
    },

    clear: async () => {
      set(INITIAL);
      await getStorageAdapter().remove(STORAGE_KEYS.tabContext);
    },
  };
});
