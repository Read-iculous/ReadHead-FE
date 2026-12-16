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
import { registerSettingsRefresh } from "./accountSync";
import { registerTabTracker } from "./tabTracker";
import { registerTabSessionJanitor } from "./tabSessionJanitor";
import { initDomainGate } from "./domainGate";
import { initReadingHistoryRecorder } from "./readingHistoryRecorder";
import { registerSseProxy } from "./apiProxy";
import { createAdapterIdentityStore, setIdentityStore } from "@/shared/services/identity";

// Surface module-graph boot failures (RH_KEEP_CONSOLE debug builds).
self.addEventListener("error", (e) => {
  console.error("[RH-SW] boot error:", (e as ErrorEvent).message);
});
self.addEventListener("unhandledrejection", (e) => {
  console.error("[RH-SW] unhandledrejection:", String((e as PromiseRejectionEvent).reason).slice(0, 300));
});

/** E2E diagnostics: each boot step isolated so one failure never kills the rest. */
function bootStep(name: string, fn: () => void): void {
  try {
    fn();
  } catch (error) {
    const message = `${name}: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`;
    console.error("[RH-SW] boot step failed:", message.slice(0, 500));
    void chrome.storage.local.set({ rh_boot_error: message.slice(0, 1000) });
  }
}

// FE-06/FE-25: extension surfaces persist identity in chrome.storage so the
// content script (isolated world) and this worker read the same identity.
bootStep("identity", () => setIdentityStore(createAdapterIdentityStore()));

// SSE proxy: content-script streams ride a Port (see apiProxy.ts).
bootStep("sse-proxy", () => registerSseProxy());

// Message bus: discriminator router shared by content scripts, Side Panel
// and the popup. Unknown types are dropped, never thrown.
bootStep("message-bus", () => registerMessageBus(backgroundMessageHandlers()));

// FE-37: Web Portal token handoff (externally_connectable) — sender-origin
// validated; foreign origins are ignored silently.
bootStep("external-handoff", () => registerExternalHandoff());

// FE-10: open storage.session writes to content scripts (dwell dismissal
// state) — content scripts are untrusted contexts by default.
bootStep("session-access", () => void ensureSessionAccessLevel());

// Tab context broadcasting (onActivated / onUpdated / onRemoved).
bootStep("tab-tracker", () => registerTabTracker());

// L6: per-tab reading sessions die with their tab even while no Side Panel
// is open, and never survive a browser restart (tab ids are reused).
bootStep("tab-sessions", () => registerTabSessionJanitor());

// FE-16: blacklisted-domain toolbar badge (⊘ graying) per tab.
bootStep("domain-gate", () => initDomainGate());

// FE-29: reading-history dwell aggregation (boot retry queue drained first).
bootStep("reading-history", () => initReadingHistoryRecorder());

// Auxiliary Side Panel openers + background-sync alarm handler.
bootStep("context-menus", () => ensureContextMenus());
bootStep("commands", () => registerCommandHandler());
bootStep("alarms", () => registerAlarmHandler());
// L3: settings follow the portal on browser start, worker wake and tab switch.
bootStep("settings-refresh", () => registerSettingsRefresh());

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
