/**
 * Minimal IndexedDB helper (FE-18) — the offline outbox store. IndexedDB is
 * available in every extension context (side panel, popup, service worker)
 * and the web portal; the web `localStorage` fallback below keeps the web
 * build and jsdom tests working where IDB is unavailable.
 */

export interface IdbStore {
  getAll<T>(): Promise<T[]>;
  put<T>(value: T, key?: IDBValidKey): Promise<void>;
  delete(key: IDBValidKey): Promise<void>;
  clear(): Promise<void>;
}

function openDb(name: string, storeName: string): Promise<IDBDatabase | null> {
  return new Promise((resolve) => {
    if (typeof indexedDB === "undefined") {
      resolve(null);
      return;
    }
    const request = indexedDB.open(name, 1);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(storeName)) {
        db.createObjectStore(storeName, { keyPath: "id", autoIncrement: true });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => resolve(null);
    request.onblocked = () => resolve(null);
  });
}

async function withStore<T>(
  name: string,
  storeName: string,
  run: (store: IDBObjectStore) => IDBRequest<T> | void,
  mode: IDBTransactionMode,
): Promise<T | null> {
  const db = await openDb(name, storeName);
  if (!db) return null;
  try {
    return await new Promise<T | null>((resolve) => {
      const tx = db.transaction(storeName, mode);
      const store = tx.objectStore(storeName);
      const request = run(store);
      tx.onabort = () => resolve(null);
      tx.onerror = () => resolve(null);
      tx.oncomplete = () =>
        resolve(request && "result" in request ? ((request.result as T) ?? null) : null);
    });
  } finally {
    db.close();
  }
}

/**
 * Web fallback store: array-backed localStorage mirror preserving enqueue
 * order (FIFO). Adequate for tests and the web build without IDB.
 */
function createFallbackStore(storageKey: string): IdbStore {
  const read = (): unknown[] => {
    try {
      return JSON.parse(localStorage.getItem(storageKey) ?? "[]") as unknown[];
    } catch {
      return [];
    }
  };
  const write = (items: unknown[]): void => {
    try {
      localStorage.setItem(storageKey, JSON.stringify(items));
    } catch {
      // Quota — the outbox refuse-to-queue policy surfaces upstream.
    }
  };
  return {
    async getAll<T>() {
      return read() as T[];
    },
    async put<T>(value: T) {
      const items = read();
      items.push(value);
      write(items);
    },
    async delete(key) {
      write(
        read().filter((item) => (item as { id?: IDBValidKey }).id !== key),
      );
    },
    async clear() {
      try {
        localStorage.removeItem(storageKey);
      } catch {
        // Ignore.
      }
    },
  };
}

export function createIdbStore(name: string, storeName: string, fallbackKey: string): IdbStore {
  let idbAvailable: boolean | null = null;
  const fallback = createFallbackStore(fallbackKey);
  return {
    async getAll<T>() {
      if (idbAvailable === null) {
        const db = await openDb(name, storeName);
        if (!db) {
          idbAvailable = false;
          return fallback.getAll<T>();
        }
        db.close();
        idbAvailable = true;
      }
      if (!idbAvailable) return fallback.getAll<T>();
      const rows = await withStore<unknown[]>(name, storeName, (store) => store.getAll(), "readonly");
      if (rows === null) return fallback.getAll<T>();
      return rows as T[];
    },
    async put<T>(value: T, key?: IDBValidKey) {
      if (idbAvailable === false) return fallback.put(value);
      const done = await withStore(name, storeName, (store) => {
        if (key !== undefined) store.put(value, key);
        else store.put(value);
      }, "readwrite");
      if (done === null) {
        idbAvailable = false;
        return fallback.put(value);
      }
    },
    async delete(key) {
      if (idbAvailable === false) return fallback.delete(key);
      const done = await withStore(name, storeName, (store) => {
        store.delete(key);
      }, "readwrite");
      if (done === null) return fallback.delete(key);
    },
    async clear() {
      await fallback.clear();
      await withStore(name, storeName, (store) => {
        store.clear();
      }, "readwrite");
    },
  };
}
