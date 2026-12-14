/**
 * Typed message bus (FE-06) — the service worker's only job is to be a
 * stateless router (ADR-02): discriminate `ExtensionMessage.type` and hand
 * the payload to the right handler. Zero in-memory cross-turn state.
 *
 * Every `chrome.runtime` exit-point goes through the guarded helpers so an
 * extension reload/update ("Extension context invalidated") surfaces one
 * typed error instead of crashing surfaces — the banner decision is the
 * caller's, the draft is safe in chrome.storage.local.
 */
import type { ExtensionMessage, Result } from "@/shared/types/messages";
import { isExtensionMessage } from "@/shared/types/messages";

/** Thrown by guarded chrome.runtime helpers after an extension reload/update. */
export class ExtensionContextInvalidatedError extends Error {
  constructor(cause: unknown) {
    super("Extension was updated — reload this page.", { cause });
    this.name = "ExtensionContextInvalidatedError";
  }
}

export function isContextInvalidated(error: unknown): boolean {
  return (
    error instanceof ExtensionContextInvalidatedError ||
    (error instanceof Error && /extension context invalidated/i.test(error.message))
  );
}

// ---------------------------------------------------------------------------
// Guarded send helpers (used by every surface, not just the worker)
// ---------------------------------------------------------------------------

export async function sendMessage<T = void>(message: ExtensionMessage): Promise<T> {
  try {
    return (await chrome.runtime.sendMessage(message)) as T;
  } catch (error) {
    if (isContextInvalidated(error)) throw new ExtensionContextInvalidatedError(error);
    throw error;
  }
}

export async function sendToTab<T = void>(tabId: number, message: ExtensionMessage): Promise<T> {
  try {
    return (await chrome.tabs.sendMessage(tabId, message)) as T;
  } catch (error) {
    if (isContextInvalidated(error)) throw new ExtensionContextInvalidatedError(error);
    throw error;
  }
}

/**
 * Panel/popup-side subscription (FE-11): the Side Panel listens for
 * background broadcasts (e.g. `TAB_CONTEXT_SWITCHED`) through the same
 * discriminated-union type guard the worker router uses. Unknown types are
 * dropped, never thrown. Returns an unsubscribe function.
 */
export function onExtensionMessage(
  listener: (message: ExtensionMessage) => void,
): () => void {
  const wrapped = (message: unknown): void => {
    if (isExtensionMessage(message)) listener(message);
  };
  chrome.runtime.onMessage.addListener(wrapped);
  return () => chrome.runtime.onMessage.removeListener(wrapped);
}

// ---------------------------------------------------------------------------
// Worker-side router
// ---------------------------------------------------------------------------

export type MessageHandlers = {
  [K in ExtensionMessage as K["type"]]: (
    message: Extract<ExtensionMessage, { type: K["type"] }>,
    sender: chrome.runtime.MessageSender,
  ) => Promise<unknown> | unknown;
};

type Router = Map<
  string,
  // Handlers are narrowed per-variant at registration; `never` in the stored
  // signature keeps contravariance happy while dispatch casts back.
  (message: never, sender: chrome.runtime.MessageSender) => Promise<unknown> | unknown
>;

/**
 * Register the worker's message router. One listener for the whole bus;
 * each handler resolves a `Promise` — the listener keeps the sendResponse
 * channel open (`return true`) until the promise settles.
 */
export function registerMessageBus(handlers: Partial<MessageHandlers>): void {
  const router: Router = new Map(Object.entries(handlers));

  chrome.runtime.onMessage.addListener(
    (
      raw: unknown,
      sender: chrome.runtime.MessageSender,
      sendResponse: (response?: unknown) => void,
    ): boolean => {
      if (!isExtensionMessage(raw)) {
        // Unknown/foreign payload: never throw from a shared listener.
        sendResponse({ ok: false, error: "UNKNOWN_MESSAGE_TYPE" });
        return false;
      }
      const handler = router.get(raw.type);
      if (!handler) {
        // Another context owns this type (e.g. Side Panel's own listener).
        return false;
      }
      void (async () => {
        try {
          const value = await handler(raw as never, sender);
          sendResponse({ ok: true, value } satisfies Result<unknown>);
        } catch (error) {
          sendResponse({ ok: false, error: error instanceof Error ? error.message : String(error) });
        }
      })();
      return true; // async response
    },
  );
}
