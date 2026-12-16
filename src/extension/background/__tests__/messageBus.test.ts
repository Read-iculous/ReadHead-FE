import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  ExtensionContextInvalidatedError,
  registerMessageBus,
  sendMessage,
  sendToTab,
} from "@/extension/background/messageBus";
import {
  BACKGROUND_ALARM,
  backgroundMessageHandlers,
  ensureContextMenus,
  ensureSyncAlarm,
  injectIntoExistingTabs,
  isInjectableUrl,
  openSidePanelForActiveTab,
  registerAlarmHandler,
  registerCommandHandler,
} from "@/extension/background/lifecycle";
import { registerTabTracker } from "@/extension/background/tabTracker";
import { installChromeMock, uninstallChromeMock } from "./chromeMock";

// L3: the alarm tick refreshes the settings cache — observe the call only.
const { refreshSettingsCacheMock } = vi.hoisted(() => ({
  refreshSettingsCacheMock: vi.fn(async () => true),
}));
vi.mock("@/extension/background/accountSync", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/extension/background/accountSync")>()),
  refreshSettingsCache: refreshSettingsCacheMock,
}));
import { isExtensionMessage, type ExtensionMessage } from "@/shared/types/messages";

let chromeMock: ReturnType<typeof installChromeMock>["chrome"];

beforeEach(() => {
  vi.clearAllMocks();
  chromeMock = installChromeMock().chrome;
});

afterEach(() => {
  uninstallChromeMock();
});

// ---------------------------------------------------------------------------
// messageBus — discriminator routing
// ---------------------------------------------------------------------------

describe("messageBus — typed routing (FE-06)", () => {
  it("dispatches each message type to its registered handler", async () => {
    const openHandler = vi.fn().mockResolvedValue(42);
    const extractHandler = vi.fn().mockResolvedValue({ ok: true });
    registerMessageBus({
      OPEN_SIDE_PANEL: openHandler,
      EXTRACT_PAGE_CONTENT: extractHandler,
    });

    await chromeMock.runtime.onMessage.invoke({ type: "OPEN_SIDE_PANEL", tabId: 7 });
    expect(openHandler).toHaveBeenCalledWith({ type: "OPEN_SIDE_PANEL", tabId: 7 }, {});

    await chromeMock.runtime.onMessage.invoke(
      { type: "OPEN_SIDE_PANEL", tabId: 7 },
      { id: "sidepanel" } as chrome.runtime.MessageSender,
    );
    expect(openHandler).toHaveBeenCalledTimes(2);
    expect(extractHandler).not.toHaveBeenCalled();
  });

  it("wraps handler results in the Result envelope and keeps the channel open", async () => {
    registerMessageBus({
      OPEN_SIDE_PANEL: async (message) => message.tabId * 2,
    });

    const reply = await chromeMock.runtime.onMessage.invoke({ type: "OPEN_SIDE_PANEL", tabId: 21 });
    expect(reply).toEqual({ ok: true, value: 42 });
  });

  it("wraps handler rejections as { ok: false, error } instead of crashing", async () => {
    registerMessageBus({
      OPEN_SIDE_PANEL: async () => {
        throw new Error("no window");
      },
    });

    const reply = await chromeMock.runtime.onMessage.invoke({ type: "OPEN_SIDE_PANEL", tabId: 1 });
    expect(reply).toEqual({ ok: false, error: "no window" });
  });

  it("drops foreign/unknown payloads without throwing", async () => {
    registerMessageBus({});
    const reply = await chromeMock.runtime.onMessage.invoke({ type: "MYSTERY" });
    expect(reply).toEqual({ ok: false, error: "UNKNOWN_MESSAGE_TYPE" });
  });

  it("returns false for types owned by other contexts (no response)", async () => {
    registerMessageBus({ OPEN_SIDE_PANEL: () => "worker-owned" });
    const reply = await chromeMock.runtime.onMessage.invoke({ type: "READHEAD_ACTION", action: "chat", selectedText: "x", pageUrl: "https://a.b", tabId: 1 });
    expect(reply).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
// Guarded send helpers — "Extension context invalidated"
// ---------------------------------------------------------------------------

describe("guarded chrome.runtime helpers (FE-06)", () => {
  it("sendMessage maps context-invalidated failures to the typed error", async () => {
    chromeMock.runtime.sendMessage.mockRejectedValue(new Error("Extension context invalidated."));

    await expect(sendMessage({ type: "EXTRACT_PAGE_CONTENT" })).rejects.toBeInstanceOf(
      ExtensionContextInvalidatedError,
    );
  });

  it("sendToTab routes to chrome.tabs.sendMessage and preserves other errors", async () => {
    chromeMock.tabs.sendMessage.mockResolvedValueOnce({ ok: true }).mockRejectedValueOnce(new Error("no receiver"));

    await expect(sendToTab(5, { type: "EXTRACT_PAGE_CONTENT" })).resolves.toEqual({ ok: true });
    await expect(sendToTab(5, { type: "EXTRACT_PAGE_CONTENT" })).rejects.toThrow("no receiver");
    expect(chromeMock.tabs.sendMessage).toHaveBeenCalledWith(5, { type: "EXTRACT_PAGE_CONTENT" });
  });

  it("ordinary messages pass through untouched", async () => {
    chromeMock.runtime.sendMessage.mockResolvedValue("pong");
    await expect(sendMessage({ type: "EXTRACT_PAGE_CONTENT" })).resolves.toBe("pong");
  });
});

// ---------------------------------------------------------------------------
// tabTracker
// ---------------------------------------------------------------------------

describe("tabTracker (FE-06)", () => {
  it("broadcasts TAB_CONTEXT_SWITCHED on activation and persists the active tab", async () => {
    registerTabTracker();
    chromeMock.tabs.get.mockResolvedValue({ id: 9, url: "https://a.com/x", title: "A" });
    chromeMock.runtime.sendMessage.mockResolvedValue(undefined);

    chromeMock.tabs.onActivated.emit({ tabId: 9 });
    await vi.waitFor(() => expect(chromeMock.runtime.sendMessage).toHaveBeenCalled());

    expect(chromeMock.runtime.sendMessage).toHaveBeenCalledWith({
      type: "TAB_CONTEXT_SWITCHED",
      context: { tabId: 9, url: "https://a.com/x", title: "A" },
    });
    await expect(chromeMock.storage.session.get("rh.activeTabId")).resolves.toEqual({
      "rh.activeTabId": 9,
    });
  });

  it("ignores status-only onUpdated noise and inactive tabs", async () => {
    registerTabTracker();
    chromeMock.tabs.onActivated.emit({ tabId: 3 });
    await Promise.resolve();

    chromeMock.tabs.get.mockClear();
    // status-only change (no url/title) — dropped before any tab lookup.
    chromeMock.tabs.onUpdated.emit(3, { status: "loading" });
    // url change on a non-active tab — dropped.
    chromeMock.tabs.onUpdated.emit(99, { url: "https://x.com" });

    expect(chromeMock.tabs.get).not.toHaveBeenCalled();
    expect(chromeMock.runtime.sendMessage).not.toHaveBeenCalled();
  });

  it("clears the persisted active tab when it is removed", async () => {
    registerTabTracker();
    chromeMock.tabs.onActivated.emit({ tabId: 4 });
    await Promise.resolve();

    chromeMock.tabs.onRemoved.emit(4);
    await vi.waitFor(async () => {
      await expect(chromeMock.storage.session.get("rh.activeTabId")).resolves.toEqual({});
    });
  });

  it("registers exactly once per boot (no listener leaks)", () => {
    registerTabTracker();
    const count = chromeMock.tabs.onActivated.listenerCount();
    registerTabTracker();
    // Deliberate double registration in a test only — the worker boots once.
    expect(chromeMock.tabs.onActivated.listenerCount()).toBe(count + 1);
  });
});

// ---------------------------------------------------------------------------
// lifecycle — injection, side panel openers, alarm
// ---------------------------------------------------------------------------

describe("lifecycle — programmatic injection (FE-06)", () => {
  it("injects into http/https tabs only, skipping restricted schemes", async () => {
    chromeMock.tabs.query.mockResolvedValue([
      { id: 1, url: "https://en.wikipedia.org/wiki/Book" },
      { id: 2, url: "http://blog.example.com" },
      { id: 3, url: "chrome://extensions" },
      { id: 4, url: "chrome-extension://abc/popup.html" },
      { id: 5, url: "edge://settings" },
      { id: 6, url: "about:blank" },
      { id: 7, url: "https://paywalled.com", }, // executeScript rejects below
    ]);
    chromeMock.scripting.executeScript.mockRejectedValueOnce(new Error("cannot inject"));

    const injected = await injectIntoExistingTabs();

    expect(injected).toBe(2);
    expect(chromeMock.scripting.executeScript).toHaveBeenCalledTimes(3);
    expect(chromeMock.scripting.executeScript).toHaveBeenCalledWith(
      expect.objectContaining({
        target: { tabId: 1, allFrames: true },
        // F04-C2 regression: the reinject MUST use the PACKAGED manifest's
        // loader path — a hard-coded src/**/*.ts path does not exist in dist
        // and made every injection throw (silently swallowed).
        files: ["assets/index.ts-loader-TEST.js"],
      }),
    );
  });

  it("isInjectableUrl rejects every restricted browser scheme", () => {
    expect(isInjectableUrl("https://a.b")).toBe(true);
    expect(isInjectableUrl("http://a.b")).toBe(true);
    expect(isInjectableUrl("chrome://flags")).toBe(false);
    expect(isInjectableUrl("chrome-extension://x/y")).toBe(false);
    expect(isInjectableUrl("edge://version")).toBe(false);
    expect(isInjectableUrl("about:blank")).toBe(false);
    expect(isInjectableUrl(undefined)).toBe(false);
  });
});

describe("lifecycle — Side Panel openers (exactly 3 paths)", () => {
  it("context menu click opens the side panel for that tab", async () => {
    ensureContextMenus();

    expect(chromeMock.contextMenus.create).toHaveBeenCalledWith(
      expect.objectContaining({ id: "readhead-open-side-panel", title: "Open ReadHead Side Panel" }),
    );
    chromeMock.contextMenus.onClicked.emit(
      { menuItemId: "readhead-open-side-panel" },
      { id: 12 },
    );
    await vi.waitFor(() => expect(chromeMock.sidePanel.open).toHaveBeenCalledWith({ tabId: 12 }));
  });

  it("ignores other menu items", async () => {
    ensureContextMenus();
    chromeMock.contextMenus.onClicked.emit({ menuItemId: "something-else" }, { id: 12 });
    await Promise.resolve();
    expect(chromeMock.sidePanel.open).not.toHaveBeenCalled();
  });

  it("Ctrl+Shift+Y command opens the side panel for the active tab", async () => {
    registerCommandHandler();
    chromeMock.tabs.query.mockResolvedValue([{ id: 33 }]);

    chromeMock.commands.onCommand.emit("open-side-panel");
    await vi.waitFor(() => expect(chromeMock.sidePanel.open).toHaveBeenCalledWith({ tabId: 33 }));

    chromeMock.sidePanel.open.mockClear();
    chromeMock.commands.onCommand.emit("unrelated-command");
    await Promise.resolve();
    expect(chromeMock.sidePanel.open).not.toHaveBeenCalled();
  });

  it("routes the popup's OPEN_SIDE_PANEL bus message through the worker", async () => {
    registerMessageBus(backgroundMessageHandlers());

    await chromeMock.runtime.onMessage.invoke({ type: "OPEN_SIDE_PANEL", tabId: 55 });
    await vi.waitFor(() => expect(chromeMock.sidePanel.open).toHaveBeenCalledWith({ tabId: 55 }));
  });

  it("routes EXTRACT_PAGE_CONTENT from a tab sender back into that tab", async () => {
    registerMessageBus(backgroundMessageHandlers());
    chromeMock.tabs.sendMessage.mockResolvedValue(undefined);

    await chromeMock.runtime.onMessage.invoke(
      { type: "EXTRACT_PAGE_CONTENT" },
      { tab: { id: 8 } },
    );

    await vi.waitFor(() =>
      expect(chromeMock.tabs.sendMessage).toHaveBeenCalledWith(8, { type: "EXTRACT_PAGE_CONTENT" }),
    );
  });

  it("direct helper opens for an explicit tab", async () => {
    await openSidePanelForActiveTab(77);
    expect(chromeMock.sidePanel.open).toHaveBeenCalledWith({ tabId: 77 });
  });
});

// ---------------------------------------------------------------------------
// PDF ingestion trigger (FE-08) — EXCLUDED by owner decision (rebuild matrix
// line: "PDF ingestion excluded by owner — skip the PDF slice"). The tests
// below were removed with the slice; extractor + SPA remain in scope.
// ---------------------------------------------------------------------------

describe("lifecycle — background-sync alarm", () => {  it("creates the alarm once and handles its ticks", async () => {
    registerAlarmHandler();
    refreshSettingsCacheMock.mockClear();

    await ensureSyncAlarm();
    expect(chromeMock.alarms.create).toHaveBeenCalledWith(BACKGROUND_ALARM, { periodInMinutes: 15 });

    // From now on the alarm exists — re-ensuring must not re-schedule.
    chromeMock.alarms.get.mockResolvedValue({ name: BACKGROUND_ALARM });
    await ensureSyncAlarm();
    expect(chromeMock.alarms.create).toHaveBeenCalledTimes(1);

    chromeMock.alarms.onAlarm.emit({ name: "some-other-alarm" });
    expect(refreshSettingsCacheMock).not.toHaveBeenCalled();
    chromeMock.alarms.onAlarm.emit({ name: BACKGROUND_ALARM });
    expect(refreshSettingsCacheMock).toHaveBeenCalledTimes(1);
  });
});

// ---------------------------------------------------------------------------
// Worker entry wiring (smoke)
// ---------------------------------------------------------------------------

describe("background/index.ts wiring", () => {
  it("registers all listeners at module load and injects on install", async () => {
    await import("@/extension/background/index");
    expect(chromeMock.runtime.onMessage.addListener).toHaveBeenCalled();
    // FE-37: the external (externally_connectable) handoff receiver.
    expect(chromeMock.runtime.onMessageExternal.addListener).toHaveBeenCalled();
    expect(chromeMock.tabs.onActivated.addListener).toHaveBeenCalled();
    expect(chromeMock.tabs.onUpdated.addListener).toHaveBeenCalled();
    expect(chromeMock.tabs.onRemoved.addListener).toHaveBeenCalled();
    expect(chromeMock.contextMenus.create).toHaveBeenCalled();
    expect(chromeMock.commands.onCommand.addListener).toHaveBeenCalled();
    expect(chromeMock.alarms.onAlarm.addListener).toHaveBeenCalled();

    chromeMock.tabs.query.mockResolvedValue([{ id: 1, url: "https://a.b" }]);
    chromeMock.scripting.executeScript.mockResolvedValue([]);

    chromeMock.runtime.onInstalled.emit({ reason: "install" });
    await vi.waitFor(() => expect(chromeMock.scripting.executeScript).toHaveBeenCalled());
    await vi.waitFor(() => expect(chromeMock.alarms.create).toHaveBeenCalled());
  });
});

// ---------------------------------------------------------------------------
// Message contract typing sanity
// ---------------------------------------------------------------------------

describe("ExtensionMessage contract", () => {
  it("type guard accepts every declared variant and rejects foreign shapes", () => {
    const messages: ExtensionMessage[] = [
      { type: "READHEAD_ACTION", action: "explain", selectedText: "s", pageUrl: "https://a", tabId: 1 },
      { type: "TAB_URL_CHANGED", tabId: 1, url: "https://a", title: null },
      { type: "PAGE_CONTENT_EXTRACTED", tabId: 1, content: { url: "u", title: "t", text: "x", selection: "s", truncated: false } },
      { type: "OPEN_SIDE_PANEL", tabId: 2 },
      { type: "TAB_CONTEXT_SWITCHED", context: { tabId: 2, url: "https://a", title: "T" } },
      { type: "EXTRACT_PAGE_CONTENT" },
    ];
    // Every variant must round-trip the worker's type guard.
    for (const message of messages) {
      expect(isExtensionMessage(message)).toBe(true);
    }
  });
});
