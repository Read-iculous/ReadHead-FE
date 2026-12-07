/**
 * X-User-ID identity (FE-03, owner decision 2026-12-05).
 *
 * The client authenticates with a persistent `X-User-ID` header — no JWT,
 * no OAuth, no refresh. Storage is abstracted so the extension can back it
 * with `chrome.storage.local` (FE-06/FE-25) while web portal/preview uses
 * localStorage. ADR-01: this module never imports `chrome.*` itself.
 */
import { normalizeApiOrigin } from "./config";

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

const IDENTITY_KEY = "rh.identity";

/** localStorage-backed default (web portal, vite preview, tests). */
export function createLocalStorageIdentityStore(storage: Storage = window.localStorage): IdentityStore {
  return {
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

let activeStore: IdentityStore = createLocalStorageIdentityStore();

/** Extension bootstrap swaps this for the chrome.storage-backed store. */
export function setIdentityStore(store: IdentityStore): void {
  activeStore = store;
}

export function getIdentityStore(): IdentityStore {
  return activeStore;
}

export async function currentIdentity(): Promise<Identity | null> {
  return activeStore.read();
}

/** Origin the next request should target: per-profile override > default. */
export function resolveApiOrigin(identity: Identity | null): string {
  const override = identity?.apiOrigin;
  return override ? normalizeApiOrigin(override) : (
    import.meta.env.VITE_API_BASE_URL || "http://localhost:8000"
  ).replace(/\/$/, "");
}
