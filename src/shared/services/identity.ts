/**
 * X-User-ID identity (FE-03, owner decision 2026-12-05).
 *
 * The client authenticates with a persistent `X-User-ID` header — no JWT,
 * no OAuth, no refresh. Storage is abstracted so the extension can back it
 * with `chrome.storage.local` (FE-06/FE-25) while web portal/preview uses
 * localStorage. ADR-01: this module never imports `chrome.*` itself.
 */
import { normalizeApiOrigin } from "./config";
import { getStorageAdapter, STORAGE_KEYS } from "./storageAdapter";

export interface Identity {
  /** Backend user UUID — sent verbatim as the `X-User-ID` header. */
  userId: string;
  /** Optional per-profile backend origin override (multi-backend setup). */
  apiOrigin?: string;
}

export interface IdentityStore {
  read(): Promise<Identity | null>;
  write(identity: Identity): Promise<void>;
  clear(): Promise<void>;
}

/** Normalized storage key (AC: DevTools shows `readhead_auth`, `readhead_settings`). */
export const IDENTITY_KEY = "readhead_auth";

/** localStorage-backed default (web portal, vite preview, tests). */
export function createLocalStorageIdentityStore(storage: Storage = window.localStorage): IdentityStore {  return {
    async read(): Promise<Identity | null> {
      try {
        const raw = storage.getItem(IDENTITY_KEY);
        if (!raw) return null;
        const value: unknown = JSON.parse(raw);
        if (
          value &&
          typeof value === "object" &&
          typeof (value as Identity).userId === "string" &&
          (value as Identity).userId.length > 0
        ) {
          return value as Identity;
        }
        return null;
      } catch {
        return null;
      }
    },
    async write(identity: Identity): Promise<void> {
      storage.setItem(IDENTITY_KEY, JSON.stringify(identity));
    },
    async clear(): Promise<void> {
      storage.removeItem(IDENTITY_KEY);
    },
  };
}

/**
 * Adapter-backed store — unified with the FE-05 storage abstraction so the
 * extension persists identity in `chrome.storage.local` (survives service
 * worker restarts) while web uses the same normalized `readhead_auth` key.
 *
 * Migration: builds before the extension-wide swap (FE-32 note) wrote the
 * identity into the extension page's localStorage — invisible to content
 * scripts (their localStorage is the HOST page's) and to the service worker
 * (which has none). The read path therefore promotes a localStorage identity
 * into chrome.storage exactly once; service workers skip the localStorage
 * probe entirely (no window there).
 */
export function createAdapterIdentityStore(): IdentityStore {
  const adapter = getStorageAdapter();
  return {
    read: async () => {
      const stored = await adapter.get<Identity>(STORAGE_KEYS.auth);
      if (stored) return stored;
      if (typeof window === "undefined" || !window.localStorage) return null;
      try {
        const raw = window.localStorage.getItem(IDENTITY_KEY);
        if (!raw) return null;
        const identity = JSON.parse(raw) as Identity;
        if (!identity || typeof identity.userId !== "string" || identity.userId.length === 0) {
          return null;
        }
        await adapter.set(STORAGE_KEYS.auth, identity);
        return identity;
      } catch {
        return null;
      }
    },
    write: (identity) => adapter.set(STORAGE_KEYS.auth, identity),
    clear: async () => {
      await adapter.remove(STORAGE_KEYS.auth);
      if (typeof window !== "undefined" && window.localStorage) {
        try {
          window.localStorage.removeItem(IDENTITY_KEY);
        } catch {
          // best-effort — chrome.storage is the source of truth
        }
      }
    },
  };
}

/**
 * Module-eval safety (real-stack E2E 2026-12-10): the previous module-level
 * `createLocalStorageIdentityStore()` call evaluated `window.localStorage`
 * as a default parameter the moment this module was imported — inside the
 * service worker (no `window`) that ReferenceError killed the ENTIRE module
 * graph, so the SW booted with zero message listeners and every proxied
 * request hung. The default store is therefore created lazily and only
 * touches `window` where one exists.
 */
let activeStore: IdentityStore | null = null;

function defaultIdentityStore(): IdentityStore {
  if (typeof window !== "undefined" && window.localStorage) {
    return createLocalStorageIdentityStore(window.localStorage);
  }
  // Service worker / non-window context: the extension boot swaps in the
  // chrome.storage-backed adapter before any real read; until then an inert
  // store keeps module evaluation alive instead of crashing it.
  return {
    async read() {
      return null;
    },
    async write() {
      return undefined;
    },
    async clear() {
      return undefined;
    },
  };
}

/** Extension bootstrap swaps this for the chrome.storage-backed store. */
export function setIdentityStore(store: IdentityStore): void {
  activeStore = store;
}

export function getIdentityStore(): IdentityStore {
  return (activeStore ??= defaultIdentityStore());
}

export async function currentIdentity(): Promise<Identity | null> {
  return getIdentityStore().read();
}

/** Origin the next request should target: per-profile override > default. */
export function resolveApiOrigin(identity: Identity | null): string {
  const override = identity?.apiOrigin;
  return override ? normalizeApiOrigin(override) : (
    import.meta.env.VITE_API_BASE_URL || "http://localhost:8000"
  ).replace(/\/$/, "");
}
