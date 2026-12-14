/**
 * Minimal chrome.* mock for background tests (FE-06) — just enough behavior:
 * event channels with listener arrays, promise-wrapped storage, and a
 * runtime.onMessage channel that mimics Chrome's sendResponse contract
 * (async handlers return true and resolve via sendResponse).
 */
import { vi } from "vitest";

export type MessageListener = (
  message: unknown,
  sender: unknown,
  sendResponse: (response?: unknown) => void,
) => boolean | void;

export function eventEmitter<T extends unknown[]>() {
  const listeners: Array<(...args: T) => void> = [];
  return {
    addListener: vi.fn((fn: (...args: T) => void) => listeners.push(fn)),
    emit: (...args: T): void => {
      for (const fn of listeners) fn(...args);
    },
    listenerCount: () => listeners.length,
  };
}

export function createChromeMock() {
  const messageListeners: MessageListener[] = [];
  const externalMessageListeners: MessageListener[] = [];
  const sessionStore = new Map<string, unknown>();
  const localStore = new Map<string, unknown>();

  const chromeMock = {
    runtime: {
      lastError: undefined as { message: string } | undefined,
      getManifest: vi.fn(() => ({
        version: "0.1.0",
        // crxjs emits a hashed loader under assets/ — lifecycle reinjection
        // MUST read entry paths from here, never hard-code the source path
        // (regression: validation 01 F04-C2, 2026-12-14).
        content_scripts: [
          { js: ["assets/index.ts-loader-TEST.js"], matches: ["http://*/*", "https://*/*"] },
        ],
      })),
      sendMessage: vi.fn(),
      onInstalled: eventEmitter<[details: { reason: string }]>(),
      onStartup: eventEmitter<[]>(),
      onMessage: {
        addListener: vi.fn((fn: MessageListener) => messageListeners.push(fn)),
        /** Simulate a runtime message; resolves the (async) reply if any. */
        invoke: async (raw: unknown, sender: unknown = {}): Promise<unknown> => {
          let settled = false;
          let response: unknown;
          const sendResponse = (r?: unknown) => {
            settled = true;
            response = r;
          };
          let keepOpen = false;
          for (const fn of messageListeners) {
            if (fn(raw, sender, sendResponse) === true) keepOpen = true;
          }
          // Drain microtasks while an async handler may still call sendResponse.
          for (let i = 0; i < 50 && keepOpen && !settled; i += 1) await Promise.resolve();
          return settled ? response : undefined;
        },
      },
      // FE-37: externally_connectable channel (Web Portal token handoff).
      onMessageExternal: {
        addListener: vi.fn((fn: MessageListener) => externalMessageListeners.push(fn)),
        invoke: async (raw: unknown, sender: unknown = {}): Promise<unknown> => {
          let settled = false;
          let response: unknown;
          const sendResponse = (r?: unknown) => {
            settled = true;
            response = r;
          };
          let keepOpen = false;
          for (const fn of externalMessageListeners) {
            if (fn(raw, sender, sendResponse) === true) keepOpen = true;
          }
          for (let i = 0; i < 50 && keepOpen && !settled; i += 1) await Promise.resolve();
          return settled ? response : undefined;
        },
      },
    },
    tabs: {
      query: vi.fn(),
      get: vi.fn(),
      sendMessage: vi.fn(),
      onActivated: eventEmitter<[info: { tabId: number }]>(),
      onUpdated: eventEmitter<
        [tabId: number, changeInfo: { url?: string; title?: string; status?: string }]
      >(),
      onRemoved: eventEmitter<[tabId: number]>(),
    },
    storage: {
      session: {
        get: vi.fn(async (key: string) =>
          sessionStore.has(key) ? { [key]: sessionStore.get(key) } : {},
        ),
        set: vi.fn(async (items: Record<string, unknown>) => {
          for (const [k, v] of Object.entries(items)) sessionStore.set(k, v);
        }),
        remove: vi.fn(async (key: string) => {
          sessionStore.delete(key);
        }),
      },
      local: {
        get: vi.fn(async (key: string) =>
          localStore.has(key) ? { [key]: localStore.get(key) } : {},
        ),
        set: vi.fn(async (items: Record<string, unknown>) => {
          for (const [k, v] of Object.entries(items)) localStore.set(k, v);
        }),
        remove: vi.fn(async (key: string) => {
          localStore.delete(key);
        }),
      },
    },
    scripting: { executeScript: vi.fn() },
    contextMenus: {
      create: vi.fn(),
      removeAll: vi.fn((cb: () => void) => cb()),
      onClicked: eventEmitter<[info: { menuItemId: string | number }, tab?: { id: number }]>(),
    },
    commands: { onCommand: eventEmitter<[command: string]>() },
    alarms: {
      get: vi.fn<() => Promise<{ name: string } | undefined>>(async () => undefined),
      create: vi.fn(),
      onAlarm: eventEmitter<[alarm: { name: string }]>(),
    },
    sidePanel: { open: vi.fn() },
  };

  return { chrome: chromeMock, messageListeners };
}

export function installChromeMock(): ReturnType<typeof createChromeMock> {
  const mock = createChromeMock();
  (globalThis as { chrome?: unknown }).chrome = mock.chrome;
  return mock;
}

export function uninstallChromeMock(): void {
  delete (globalThis as { chrome?: unknown }).chrome;
}
