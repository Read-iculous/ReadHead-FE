/**
 * Chrome API mock harness (FE-23) — headless-CI-safe mock of the MV3
 * surfaces the codebase touches: `chrome.runtime` (id, lastError,
 * onMessage, sendMessage), `chrome.storage` (local + session as Map-backed
 * callback StorageAreas), `chrome.tabs` (create/query/sendMessage) and
 * `chrome.sidePanel` (setOptions/open).
 *
 * OPT-IN: `installChromeMock()` flips `isChromeExtensionEnvironment()` to
 * true — tests exercising the localStorage fallback must call
 * `uninstallChromeMock()` (or simply not install the harness).
 */
import { vi } from "vitest";

export interface MockStorageArea {
  get: (keys: string | string[] | null, callback: (result: Record<string, unknown>) => void) => void;
  set: (items: Record<string, unknown>, callback?: () => void) => void;
  remove: (keys: string | string[], callback?: () => void) => void;
  clear: (callback?: () => void) => void;
}

export interface ChromeMockHandles {
  areas: { local: Map<string, unknown>; session: Map<string, unknown> };
  sentMessages: Array<{ message: unknown }>;
  tabMessages: Array<{ tabId: number; message: unknown }>;
  createdTabs: Array<{ url?: string; active?: boolean }>;
  /** Simulate a `runtime.lastError` delivery on the next storage callback. */
  failNextStorage: (message: string) => void;
}

interface MockInternals {
  areas: { local: Map<string, unknown>; session: Map<string, unknown> };
  sentMessages: Array<{ message: unknown }>;
  tabMessages: Array<{ tabId: number; message: unknown }>;
  createdTabs: Array<{ url?: string; active?: boolean }>;
  nextStorageFailure: { message: string } | null;
  runtimeLastError: { message: string } | undefined;
}

function mockArea(store: Map<string, unknown>, internals: MockInternals): MockStorageArea {
  return {
    get(keys, callback) {
      if (internals.nextStorageFailure) {
        internals.runtimeLastError = internals.nextStorageFailure;
        internals.nextStorageFailure = null;
      }
      const result: Record<string, unknown> = {};
      const wanted =
        keys === null || keys === undefined
          ? [...store.keys()]
          : Array.isArray(keys)
            ? keys
            : [keys];
      for (const key of wanted) {
        if (store.has(key)) result[key] = store.get(key);
      }
      callback(result);
    },
    set(items, callback) {
      if (internals.nextStorageFailure) {
        internals.runtimeLastError = internals.nextStorageFailure;
        internals.nextStorageFailure = null;
      }
      for (const [key, value] of Object.entries(items)) store.set(key, value);
      callback?.();
    },
    remove(keys, callback) {
      if (internals.nextStorageFailure) {
        internals.runtimeLastError = internals.nextStorageFailure;
        internals.nextStorageFailure = null;
      }
      for (const key of Array.isArray(keys) ? keys : [keys]) store.delete(key);
      callback?.();
    },
    clear(callback) {
      if (internals.nextStorageFailure) {
        internals.runtimeLastError = internals.nextStorageFailure;
        internals.nextStorageFailure = null;
      }
      store.clear();
      callback?.();
    },
  };
}

/** Install the harness as the global `chrome`; returns inspection handles. */
export function installChromeMock(): ChromeMockHandles {
  const internals: MockInternals = {
    areas: { local: new Map<string, unknown>(), session: new Map<string, unknown>() },
    sentMessages: [],
    tabMessages: [],
    createdTabs: [],
    nextStorageFailure: null,
    runtimeLastError: undefined,
  };

  const runtime = {
    id: "test-extension-id",
    getManifest: () => ({ version: "0.1.0", manifest_version: 3 }),
    get lastError() {
      const error = internals.runtimeLastError;
      internals.runtimeLastError = undefined;
      return error;
    },
    onMessage: {
      listeners: [] as Array<
        (message: unknown, sender: unknown, sendResponse: (response?: unknown) => void) => boolean | void
      >,
      addListener(
        listener: (message: unknown, sender: unknown, sendResponse: (response?: unknown) => void) => boolean | void,
      ): void {
        runtime.onMessage.listeners.push(listener);
      },
      removeListener(
        listener: (message: unknown, sender: unknown, sendResponse: (response?: unknown) => void) => boolean | void,
      ): void {
        runtime.onMessage.listeners = runtime.onMessage.listeners.filter((candidate) => candidate !== listener);
      },
    },
    sendMessage: (message: unknown, callback?: (response: unknown) => void): void => {
      internals.sentMessages.push({ message });
      callback?.(undefined);
    },
  };

  const chromeMock = {
    runtime,
    storage: {
      local: mockArea(internals.areas.local, internals),
      session: mockArea(internals.areas.session, internals),
    },
    tabs: {
      create: (options: { url?: string; active?: boolean }, callback?: (tab: { id: number }) => void): void => {
        internals.createdTabs.push(options);
        callback?.({ id: internals.createdTabs.length });
      },
      query: (_query: unknown, callback: (tabs: Array<{ id: number; url?: string }>) => void): void => {
        callback([{ id: 1, url: "https://example.test/article" }]);
      },
      sendMessage: (tabId: number, message: unknown, callback?: (response: unknown) => void): void => {
        internals.tabMessages.push({ tabId, message });
        callback?.(undefined);
      },
    },
    sidePanel: {
      setOptions: () => undefined,
      open: () => undefined,
    },
  } as unknown as typeof chrome;

  vi.stubGlobal("chrome", chromeMock);
  return {
    areas: internals.areas,
    sentMessages: internals.sentMessages,
    tabMessages: internals.tabMessages,
    createdTabs: internals.createdTabs,
    failNextStorage: (message: string) => {
      internals.nextStorageFailure = { message };
    },
  };
}

/** Remove the harness (restores the pre-install global state). */
export function uninstallChromeMock(): void {
  vi.unstubAllGlobals();
}
