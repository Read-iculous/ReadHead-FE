/**
 * Chrome lifecycle management (FE-06): install/update re-injection, the two
 * auxiliary Side Panel openers (context menu + Ctrl+Shift+Y command), and
 * the background-sync alarm placeholder.
 *
 * Toolbar clicks open the Action Popup via the manifest `default_popup` —
 * the worker never binds `chrome.action.onClicked` (the popup is the default
 * toolbar behavior; the Side Panel opens through exactly three paths: popup
 * button, context menu, keyboard shortcut).
 */
import { sendToTab } from "./messageBus";
import type { MessageHandlers } from "./messageBus";
import { handleReadingDwellTick } from "./readingHistoryRecorder";
import { proxyApi } from "./apiProxy";
import { refreshSettingsCache, relayPurgeToTabs } from "./accountSync";
import { purgeSession as purgeTokenSession } from "@/shared/services/extensionTokenStore";
import { enqueue as outboxEnqueue } from "@/shared/services/outboxQueue";
import { STORAGE_KEYS } from "@/shared/services/storageAdapter";
import { spaMainWorldPatch } from "@/extension/content/spaMainWorldPatch";

/** Schemes a content script can never be injected into. */
export function isInjectableUrl(url: string | undefined): boolean {
  if (!url) return false;
  return url.startsWith("http://") || url.startsWith("https://");
}

/**
 * FE-10 prerequisite: content scripts are UNTRUSTED contexts — without this
 * call their writes to `chrome.storage.session` fail silently. The dwell
 * tracker's dismissal state (5-min cooldown + 3-paragraph fatigue) lives in
 * session storage, so the access level is opened once at worker boot.
 * Session storage is intentionally cleared when the browser session ends or
 * the extension reloads — never persisted across restarts (FE-10 AC).
 */
export async function ensureSessionAccessLevel(): Promise<boolean> {
  try {
    await chrome.storage.session.setAccessLevel({
      accessLevel: "TRUSTED_AND_UNTRUSTED_CONTEXTS",
    });
    return true;
  } catch {
    // Older Chrome or already-set → the tracker falls back to in-memory
    // state for this session; never fatal.
    return false;
  }
}

/**
 * Built content-script entry paths, read from the PACKAGED manifest.
 *
 * crxjs emits a hashed loader under `assets/` (e.g.
 * `assets/index.ts-loader-DLYJCZYv.js`); the source path
 * `src/extension/content/index.ts` does NOT exist in dist. A hard-coded
 * source path made EVERY `executeScript` throw and get silently swallowed
 * by the per-tab catch — the update reinject never worked (validation 01
 * F04-C2, 2026-12-14: after a real reload the old tab stayed orphaned and
 * stopped reacting to the master switch). The fallback keeps the call shape
 * for test mocks whose manifest has no content_scripts block.
 */
function contentScriptFiles(): string[] {
  const fromManifest =
    chrome.runtime.getManifest().content_scripts?.flatMap((cs) => cs.js ?? []) ?? [];
  return fromManifest.length > 0 ? fromManifest : ["src/extension/content/index.ts"];
}

/**
 * Inject the content script into every existing http/https tab. Runs on
 * install AND update — a fresh install is immediately usable and an update
 * never asks the user to refresh (draft survives in chrome.storage.local).
 */
export async function injectIntoExistingTabs(): Promise<number> {
  const tabs = await chrome.tabs.query({ url: ["http://*/*", "https://*/*"] });
  let injected = 0;
  for (const tab of tabs) {
    if (tab.id === undefined || !isInjectableUrl(tab.url)) continue;
    try {
      await chrome.scripting.executeScript({
        target: { tabId: tab.id, allFrames: true },
        files: contentScriptFiles(),
      });
      injected += 1;
    } catch (error) {
      // Chrome Web Store pages, PDF viewer frames etc. reject injection —
      // skip them, the declarative content_scripts handles normal navigations.
      console.warn("[ReadHead] injection skipped for tab", tab.id, error);
    }
  }
  return injected;
}

async function activeTabId(): Promise<number | undefined> {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  return tab?.id;
}

/** Context menu + keyboard shortcut opener (worker-registered paths). */
export async function openSidePanelForActiveTab(tabId?: number): Promise<void> {
  const id = tabId ?? (await activeTabId());
  if (id !== undefined) await chrome.sidePanel.open({ tabId: id });
}

export const CONTEXT_MENU_ID = "readhead-open-side-panel";

/** Idempotent menu registration (Chrome throws on duplicate ids — caught). */
export function ensureContextMenus(): void {
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({
      id: CONTEXT_MENU_ID,
      title: "Open ReadHead Side Panel",
      contexts: ["page", "selection", "link"],
    });
  });
  chrome.contextMenus.onClicked.addListener((info, tab) => {
    if (info.menuItemId !== CONTEXT_MENU_ID) return;
    void openSidePanelForActiveTab(tab?.id);
  });
}

/** `commands` handler — only the declared open-side-panel command. */
export function registerCommandHandler(): void {
  chrome.commands.onCommand.addListener((command) => {
    if (command !== "open-side-panel") return;
    void openSidePanelForActiveTab();
  });
}

export const BACKGROUND_ALARM = "readhead-background-sync";

/**
 * Background sync heartbeat (every 15 min): refreshes the settings cache
 * (L3). The alarm exists from FE-06 so the permission surface and
 * scheduling are stable.
 * One-shot per worker boot: onInstalled schedules, top-level registers.
 */
export async function ensureSyncAlarm(): Promise<void> {
  const existing = await chrome.alarms.get(BACKGROUND_ALARM);
  if (!existing) {
    chrome.alarms.create(BACKGROUND_ALARM, { periodInMinutes: 15 });
  }
}

export function registerAlarmHandler(): void {
  chrome.alarms.onAlarm.addListener((alarm) => {
    if (alarm.name !== BACKGROUND_ALARM) return;
    // L3: the heartbeat pulls the server settings into the shared cache —
    // content scripts and pages follow chrome.storage changes, so portal
    // edits (blacklist, Privacy Mode, proactive…) apply with nothing open.
    // Conversation/highlight sync stays with the panel's leader engine.
    void refreshSettingsCache();
  });
}

/** Handlers the worker's message bus exposes to other contexts. */
export function backgroundMessageHandlers(): Partial<MessageHandlers> {
  return {
    OPEN_SIDE_PANEL: async (message, sender) => {
      // The bubble iframe (an extension page embedded in a web tab) has no
      // tab id of its own — sender.tab IS the hosting tab. A -1 sentinel
      // from callers resolves through the sender echo.
      const tabId = message.tabId !== undefined && message.tabId >= 0 ? message.tabId : sender.tab?.id;
      if (tabId === undefined) throw new Error("OPEN_SIDE_PANEL requires a tab id");
      try {
        await chrome.sidePanel.open({ tabId });
      } catch (error) {
        // Gesture-forwarding contract (Chrome 120+): a missing user gesture
        // rejects here and the caller's catch would swallow it silently —
        // surface it for diagnostics, then keep the contract (rethrow).
        console.warn("[ReadHead] sidePanel.open rejected", error);
        throw error;
      }
      return tabId;
    },
    /** Content scripts cannot execute cross-origin fetches (Chrome 85+ CORS)
     *  — the worker runs them from its CORS-exempt extension origin. */
    API_PROXY: async (message, sender) => {
      if (sender.id !== chrome.runtime.id) throw new Error("API_PROXY foreign sender");
      return proxyApi(message);
    },
    /** Side Panel asks for extraction: route to the requesting tab's frames. */
    EXTRACT_PAGE_CONTENT: async (_message, sender) => {
      const tabId = sender.tab?.id;
      if (tabId === undefined) throw new Error("EXTRACT_PAGE_CONTENT requires a tab sender");
      return sendToTab(tabId, { type: "EXTRACT_PAGE_CONTENT" });
    },
    /** Content scripts cannot read their own tab id — echo sender.tab.id. */
    GET_TAB_INFO: async (_message, sender) => sender.tab?.id ?? null,
    /**
     * F02-C8 outbox relay (2026-12-15): the outbox IndexedDB is
     * ORIGIN-partitioned — content-script (http(s)) enqueues would land in a
     * database the panel sync-leader (extension origin) can never read.
     * The worker relays the mutation into the extension-origin outbox
     * (ADR-16 discipline intact: the worker only WRITES the queue; the
     * leader still owns every flush). Top-frame http(s) senders only.
     */
    SYNC_ENQUEUE: async (message, sender) => {
      if (
        sender.id !== chrome.runtime.id ||
        sender.frameId !== 0 ||
        !/^https?:\/\//.test(sender.url ?? "")
      ) {
        return { ok: false, error: "SYNC_ENQUEUE foreign sender" };
      }
      try {
        const item = await outboxEnqueue(message.mutation);
        return { ok: true, id: item.id };
      } catch (error) {
        return { ok: false, error: error instanceof Error ? error.message : String(error) };
      }
    },
    /**
     * Bug #9 (real-stack E2E 2026-12-10): the SPA interceptor needs the
     * PAGE's history patched, but content scripts are isolated-world (their
     * patch is invisible to the page) and inline `<script>` injection
     * violates the MV3 extension CSP. The browser-sanctioned route is a
     * MAIN-world executeScript from the worker — CSP-exempt, same-origin
     * host permissions already declared.
     */
    INJECT_SPA_PATCH: async (_message, sender) => {
      const tabId = sender.tab?.id;
      if (tabId === undefined) throw new Error("INJECT_SPA_PATCH requires a tab sender");
      await chrome.scripting.executeScript({
        target: { tabId },
        world: "MAIN",
        func: spaMainWorldPatch,
      });
      return true;
    },
    /**
     * FE-29: content-side visible-dwell delta → the reading history
     * recorder (background-owned accumulation + fire-and-forget POST).
     * Sender is validated top-frame http(s) — iframe frames never report
     * and foreign senders are dropped, mirroring the backup guard.
     */
    READING_DWELL_TICK: async (message, sender) => {
      if (
        sender.id !== chrome.runtime.id ||
        sender.frameId !== 0 ||
        sender.tab?.id === undefined ||
        !/^https?:\/\//.test(sender.url ?? "")
      ) {
        return null;
      }
      await handleReadingDwellTick({ ...message, tabId: sender.tab.id });
      return null;
    },
    /**
     * FE-13: in-page completion prompt click → open the Side Panel (the
     * content-script click gesture is forwarded by Chrome 120+) and tell the
     * panel to show the quiz card. The broadcast is best-effort: when the
     * panel is closed and the open attempt fails, no quiz UI can render —
     * the failure is logged, never thrown.
     */
    OPEN_QUIZ_PANEL: async (message) => {
      // F-QUIZ-COLD-OPEN: persist the pending open BEFORE the broadcast —
      // `QUIZ_OPEN_REQUESTED` races the panel's cold boot (sidePanel.open
      // resolves while the panel document is still loading, so the runtime
      // message can land before the panel's listener exists and is lost).
      // The panel drains this session flag at mount, closing the race.
      try {
        await chrome.storage.session.set({
          [STORAGE_KEYS.pendingQuizOpen]: {
            tabId: message.tabId,
            requestedAt: Date.now(),
          },
        });
      } catch {
        // Session storage hiccup → the live broadcast below still works.
      }
      try {
        await chrome.sidePanel.open({ tabId: message.tabId });
      } catch (error) {
        console.warn("[ReadHead] sidePanel.open failed for quiz prompt", error);
      }
      void chrome.runtime
        .sendMessage({ type: "QUIZ_OPEN_REQUESTED", tabId: message.tabId })
        .catch(() => undefined); // panel closed → nobody is listening
      return message.tabId;
    },
    /**
     * FE-17 master purge: relay the purge broadcast to every open tab's
     * content scripts (the panel/popup already received it via runtime
     * messaging). Best-effort — tabs without a listener are skipped.
     */
    ACTION_PURGE_SESSION: async (message) => {
      // L8: a surface signed out ("Đăng xuất", session-ending error) — the
      // worker's in-memory access token must not outlive it.
      purgeTokenSession();
      await relayPurgeToTabs(message.reason);
      return true;
    },
  };
}
