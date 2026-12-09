/**
 * ReadHead background service worker (FE-06).
 *
 * MV3 discipline: the worker is a **stateless router + lifecycle manager**
 * (ADR-02) — no module-level mutable state survives the ~30s idle
 * termination; anything cross-turn lives in chrome.storage. No DOM parsing,
 * no long-lived streams (SSE runs in UI document contexts, FE-04).
 *
 * Side Panel openers (AC — exactly three paths):
 *   1. Popup "Open Side Panel" button → OPEN_SIDE_PANEL bus message (FE-15)
 *   2. Context menu "Open ReadHead Side Panel"
 *   3. Ctrl+Shift+Y command (manifest `commands`)
 * The toolbar icon itself always opens the Action Popup (manifest
 * `default_popup`); the worker never binds chrome.action.onClicked.
 */
import {
  backgroundMessageHandlers,
  ensureContextMenus,
  ensureSessionAccessLevel,
  ensureSyncAlarm,
  injectIntoExistingTabs,
  registerAlarmHandler,
  registerCommandHandler,
} from "./lifecycle";
import { registerMessageBus } from "./messageBus";
import { registerExternalHandoff } from "./externalHandoff";
import { registerTabTracker } from "./tabTracker";
import { initDomainGate } from "./domainGate";
import { initReadingHistoryRecorder } from "./readingHistoryRecorder";

// Message bus: discriminator router shared by content scripts, Side Panel
// and the popup. Unknown types are dropped, never thrown.
registerMessageBus(backgroundMessageHandlers());

// FE-37: Web Portal token handoff (externally_connectable) — sender-origin
// validated; foreign origins are ignored silently.
registerExternalHandoff();

// FE-10: open storage.session writes to content scripts (dwell dismissal
// state) — content scripts are untrusted contexts by default.
void ensureSessionAccessLevel();

// Tab context broadcasting (onActivated / onUpdated / onRemoved).
registerTabTracker();

// FE-16: blacklisted-domain toolbar badge (⊘ graying) per tab.
initDomainGate();

// FE-29: reading-history dwell aggregation (boot retry queue drained first).
initReadingHistoryRecorder();

// Auxiliary Side Panel openers + background-sync alarm handler.
ensureContextMenus();
registerCommandHandler();
registerAlarmHandler();

chrome.runtime.onInstalled.addListener((details) => {
  console.info("[ReadHead] service worker installed", {
    reason: details.reason,
    version: chrome.runtime.getManifest().version,
  });
  void (async () => {
    // Re-inject into pre-existing tabs on install AND update — never ask the
    // user to refresh; the persisted draft rehydrates instantly (FE-17).
    const injected = await injectIntoExistingTabs();
    await ensureSyncAlarm();
    console.info("[ReadHead] content scripts injected into", injected, "tab(s)");
  })();
});

chrome.runtime.onStartup.addListener(() => {
  console.info("[ReadHead] service worker started");
  void ensureSyncAlarm();
});

export {};
