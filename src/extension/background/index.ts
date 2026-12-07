import { flushSync } from "@/shared/services/syncEngine";
import { streamAI } from "@/shared/services/sseStreamReader";
import type {
  PendingAction,
  Result,
  TabContext,
} from "@/shared/types/messages";
import type { StreamRequest } from "@/shared/types/api";
import "./readingExperience";
import {
  cachedExtensionEnabled,
  readExtensionEnabled,
  subscribeExtensionPower,
} from "@/shared/services/extensionPower";

const CONTEXT_PREFIX = "rh_context_";
const UI_PATHS = [
  "/src/extension/sidepanel/index.html",
  "/src/extension/popup/index.html",
  "/src/extension/options/index.html",
];
const isTrustedUI = (sender: chrome.runtime.MessageSender) =>
  sender.id === chrome.runtime.id &&
  Boolean(
    sender.url &&
      new URL(sender.url).protocol === "chrome-extension:" &&
      new URL(sender.url).host === chrome.runtime.id &&
      UI_PATHS.includes(new URL(sender.url).pathname),
  );

async function contextFor(tabId: number): Promise<TabContext> {
  const tab = await chrome.tabs.get(tabId);
  if (!tab.url || !/^https?:\/\//.test(tab.url))
    throw new Error(
      "Trang này không hỗ trợ trích xuất. Hãy mở một bài đọc HTTP hoặc HTTPS.",
    );
  const key = `${CONTEXT_PREFIX}${tabId}`;
  const cached = (await chrome.storage.session.get(key))[key] as
    | TabContext
    | undefined;
  if (cached && (cached.topUrl || cached.url) === tab.url)
    return { ...cached, title: tab.title || cached.title };
  const value: TabContext = {
    tabId,
    windowId: tab.windowId,
    url: tab.url,
    title: tab.title || tab.url,
    readingSessionId: crypto.randomUUID(),
  };
  await chrome.storage.session.set({ [key]: value });
  return value;
}

chrome.runtime.onInstalled.addListener(() => {
  void readExtensionEnabled().then((enabled) =>
    chrome.contextMenus.removeAll().then(() =>
      chrome.contextMenus.create({
        id: "readhead-open",
        title: "Mở ReadHead Side Panel",
        contexts: ["page", "selection"],
        enabled,
      }),
    ),
  );
});
subscribeExtensionPower((enabled) => {
  void chrome.contextMenus
    .update("readhead-open", { enabled })
    .catch(() => undefined);
});
void chrome.storage.local.setAccessLevel({ accessLevel: "TRUSTED_CONTEXTS" });
void chrome.storage.session.setAccessLevel({ accessLevel: "TRUSTED_CONTEXTS" });
chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (
    cachedExtensionEnabled() &&
    info.menuItemId === "readhead-open" &&
    tab?.id !== undefined
  )
    void chrome.sidePanel.open({ tabId: tab.id });
});
chrome.commands.onCommand.addListener((command, tab) => {
  if (
    cachedExtensionEnabled() &&
    command === "open-side-panel" &&
    tab?.id !== undefined
  )
    void chrome.sidePanel.open({ tabId: tab.id });
});
chrome.tabs.onRemoved.addListener((tabId) => {
  void chrome.storage.session.remove(`${CONTEXT_PREFIX}${tabId}`);
  void chrome.runtime
    .sendMessage({ type: "SOURCE_TAB_CLOSED", tabId })
    .catch(() => undefined);
});

chrome.runtime.onMessage.addListener(
  (message: unknown, sender, respond: (value: Result<unknown>) => void) => {
    if (!message || typeof message !== "object" || !("type" in message))
      return false;
    if (
      ["GET_TAB_CONTEXT", "READHEAD_ACTION"].includes(String(message.type)) &&
      !cachedExtensionEnabled()
    ) {
      respond({
        ok: false,
        error: "ReadHead đang tắt. Bật lại trong popup để tiếp tục.",
      });
      return false;
    }
    if (
      message.type === "GET_TAB_CONTEXT" &&
      isTrustedUI(sender) &&
      "tabId" in message &&
      Number.isInteger(message.tabId)
    ) {
      void contextFor(message.tabId as number)
        .then((value) => respond({ ok: true, value }))
        .catch(() =>
          respond({
            ok: false,
            error: "Không đọc được tab này. Hãy mở bài viết rồi thử lại.",
          }),
        );
      return true;
    }
    if (
      message.type === "GET_TAB_CONTEXT" &&
      sender.id === chrome.runtime.id &&
      sender.tab?.id !== undefined &&
      !("tabId" in message)
    ) {
      // FE-36 bubble mode: a content script asking for its own tab context.
      // The tab always comes from the verified sender — a content script can
      // never request another tab's context.
      void contextFor(sender.tab.id)
        .then((value) => respond({ ok: true, value }))
        .catch(() =>
          respond({
            ok: false,
            error: "Không đọc được tab này. Hãy mở bài viết rồi thử lại.",
          }),
        );
      return true;
    }
    if (
      message.type === "READHEAD_ACTION" &&
      sender.id === chrome.runtime.id &&
      Number.isInteger(sender.frameId) &&
      sender.tab?.id !== undefined &&
      sender.tab.windowId !== undefined &&
      "task" in message &&
      ["explain", "summarize", "translate", "chat"].includes(
        String(message.task),
      ) &&
      "text" in message &&
      typeof message.text === "string" &&
      message.text.length <= 10000 &&
      "pageUrl" in message &&
      message.pageUrl === sender.url &&
      /^https?:\/\//.test(sender.url || "")
    ) {
      const frameContext: TabContext = {
        tabId: sender.tab.id,
        windowId: sender.tab.windowId,
        url: sender.url!,
        topUrl: sender.tab.url,
        frameId: sender.frameId,
        title: sender.tab.title || sender.url!,
        readingSessionId: crypto.randomUUID(),
      };
      const action: PendingAction = {
        tabId: sender.tab.id,
        windowId: sender.tab.windowId,
        pageUrl: sender.url!,
        text: message.text,
        task: message.task as PendingAction["task"],
        intent:
          "intent" in message && message.intent === "highlight"
            ? "highlight"
            : undefined,
      };
      // Open immediately within the user gesture, before storage awaits.
      const opening = chrome.sidePanel.open({ tabId: sender.tab.id });
      void Promise.all([
        opening,
        (async () => {
          const key = `rh_context_${sender.tab!.id}`;
          const cached = (await chrome.storage.session.get(key))[key] as
            | TabContext
            | undefined;
          if (
            cached?.url === frameContext.url &&
            (cached.frameId || 0) === (frameContext.frameId || 0)
          )
            frameContext.readingSessionId = cached.readingSessionId;
          await chrome.storage.session.set({
            [`rh_action_${sender.tab!.id}`]: action,
            [key]: frameContext,
          });
        })(),
      ])
        .then(async () => {
          await chrome.runtime
            .sendMessage({ type: "ACTION_READY" })
            .catch(() => undefined);
          respond({ ok: true, value: null });
        })
        .catch(() =>
          respond({
            ok: false,
            error:
              "Không mở được panel. Hãy mở ReadHead từ biểu tượng extension.",
          }),
        );
      return true;
    }
    return false;
  },
);

// FE-36 bubble mode: content scripts cannot open SSE connections to the API
// origin (page-context fetch), so the bubble streams through this worker via
// a Port. The sender must be a same-extension content script; aborts come as
// messages and a disconnected port always cancels the stream.
chrome.runtime.onConnect.addListener((port) => {
  if (port.name !== "RH_BUBBLE_STREAM") return;
  if (
    port.sender?.id !== chrome.runtime.id ||
    port.sender.tab?.id === undefined
  ) {
    port.disconnect();
    return;
  }
  const controller = new AbortController();
  let request: StreamRequest | null = null;
  port.onMessage.addListener((message: unknown) => {
    if (!message || typeof message !== "object") return;
    if (
      (message as { type?: string }).type === "RH_BUBBLE_STREAM_ABORT"
    )
      controller.abort();
    if (
      (message as { type?: string }).type === "RH_BUBBLE_STREAM_START" &&
      "request" in message
    ) {
      request = (message as { request: StreamRequest }).request;
      void streamAI(request, controller.signal, (event) => {
        try {
          port.postMessage({ event });
        } catch {
          controller.abort();
        }
      }).catch((failure: unknown) => {
        try {
          port.postMessage({
            event: {
              type: "error",
              data: {
                detail:
                  failure instanceof Error
                    ? failure.message
                    : "Không nhận được phản hồi.",
              },
            },
          });
        } catch {
          // Port already gone; nothing to deliver.
        }
      });
    }
  });
  port.onDisconnect.addListener(() => controller.abort());
});

const syncWhenEnabled = async () => {
  if (await readExtensionEnabled()) await flushSync().catch(() => undefined);
};
chrome.alarms.create("readhead-sync", { periodInMinutes: 1 });
chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === "readhead-sync") void syncWhenEnabled();
});
chrome.runtime.onStartup.addListener(() => {
  void syncWhenEnabled();
});
void syncWhenEnabled();
