import { dataScope, purgeLocalData } from "./localData";
import { isExtension } from "./config";

export const SESSION_KEY = "readhead_user_session";
export interface LocalSession {
  userId: string;
  identity: string;
  apiOrigin?: string;
}
const SESSION_EVENT = "readhead:session";
let previewSession: LocalSession | null = null;

export async function readSession(): Promise<LocalSession | null> {
  if (!isExtension()) {
    if (location.pathname.startsWith("/portal")) {
      try {
        return JSON.parse(
          localStorage.getItem(SESSION_KEY) || "null",
        ) as LocalSession | null;
      } catch {
        return null;
      }
    }
    return previewSession;
  }
  const local = await chrome.storage.local.get(SESSION_KEY);
  const values = local[SESSION_KEY]
    ? local
    : await chrome.storage.session.get(SESSION_KEY);
  const value: unknown = values[SESSION_KEY];
  if (
    !value ||
    typeof value !== "object" ||
    !("userId" in value) ||
    !("identity" in value) ||
    typeof value.userId !== "string" ||
    typeof value.identity !== "string"
  )
    return null;
  return value as LocalSession;
}

async function writeSessionUnlocked(
  session: LocalSession | null,
): Promise<void> {
  if (isExtension()) {
    await chrome.storage.session.setAccessLevel({
      accessLevel: "TRUSTED_CONTEXTS",
    });
    await chrome.storage.local.setAccessLevel({
      accessLevel: "TRUSTED_CONTEXTS",
    });
    if (session) {
      await chrome.storage.local.set({ [SESSION_KEY]: session });
      await chrome.storage.session.remove(SESSION_KEY);
    } else {
      const stored = await chrome.storage.session.get(null);
      await chrome.storage.session.remove(
        Object.keys(stored).filter(
          (key) => key === SESSION_KEY || key.startsWith("rh_"),
        ),
      );
      await chrome.storage.local.remove(SESSION_KEY);
    }
  } else {
    previewSession = session;
    if (location.pathname.startsWith("/portal")) {
      if (session) localStorage.setItem(SESSION_KEY, JSON.stringify(session));
      else localStorage.removeItem(SESSION_KEY);
    }
    window.dispatchEvent(new Event(SESSION_EVENT));
  }
}

async function withIdentityLock<T>(apply: () => Promise<T>): Promise<T> {
  return typeof navigator !== "undefined" && navigator.locks
    ? await navigator.locks.request("readhead-identity", apply)
    : apply();
}

export function writeSession(session: LocalSession | null): Promise<void> {
  return withIdentityLock(() => writeSessionUnlocked(session));
}
export async function restoreSession(): Promise<LocalSession | null> {
  if (!isExtension()) return readSession();
  return withIdentityLock(async () => {
    const session = await readSession();
    const local = await chrome.storage.local.get(SESSION_KEY);
    if (session && !local[SESSION_KEY]) await writeSessionUnlocked(session);
    return session;
  });
}

export async function clearSession(expectedIdentity?: string): Promise<void> {
  // A stale request must never disconnect a newly selected user.
  await withIdentityLock(async () => {
    if (
      expectedIdentity &&
      (await readSession())?.identity !== expectedIdentity
    )
      return;
    const previous = await readSession();
    await writeSessionUnlocked(null);
    if (previous) await purgeLocalData(dataScope(previous));
  });
}

export function subscribeSession(listener: () => void): () => void {
  if (!isExtension()) {
    window.addEventListener(SESSION_EVENT, listener);
    window.addEventListener("storage", listener);
    return () => {
      window.removeEventListener(SESSION_EVENT, listener);
      window.removeEventListener("storage", listener);
    };
  }
  const changed = (
    changes: Record<string, chrome.storage.StorageChange>,
    area: string,
  ) => {
    if ((area === "session" || area === "local") && SESSION_KEY in changes)
      listener();
  };
  chrome.storage.onChanged.addListener(changed);
  return () => chrome.storage.onChanged.removeListener(changed);
}
