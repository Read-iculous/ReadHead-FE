/**
 * ReadHead background service worker (FE-01 scaffold).
 *
 * ES module MV3 worker — registered in `manifest.config.ts`. Full lifecycle,
 * tab messaging, alarms and the `open-side-panel` command handler arrive with FE-06.
 * For now this only guarantees the worker registers as an active module and
 * reacts to install/update, which the FE-01 acceptance criteria verify.
 */

chrome.runtime.onInstalled.addListener((details) => {
  console.info("[ReadHead] service worker installed", {
    reason: details.reason,
    version: chrome.runtime.getManifest().version,
  });
});

chrome.runtime.onStartup.addListener(() => {
  console.info("[ReadHead] service worker started");
});

// Placeholder no-op listener so the module graph stays alive; FE-06 replaces this
// with real chrome.sidePanel.open() wiring for the Ctrl+Shift+Y command.
chrome.commands?.onCommand.addListener((command) => {
  console.info("[ReadHead] command received (handler lands in FE-06)", command);
});

export {};
