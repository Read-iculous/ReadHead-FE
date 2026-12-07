import { isExtension } from "./config";
import type { PageContent, Result, TabContext } from "@/shared/types/messages";

/**
 * FE-36: in bubble mode the workspace runs inside a content script where
 * `chrome.tabs`/`chrome.windows` are unavailable. The bubble registers
 * local implementations (the page IS the content script's own document),
 * so shared code keeps one call surface for both presentations.
 */
let localPageExtractor: (() => PageContent) | null = null;
let localCitationRevealer:
  ((pageUrl: string, text: string) => boolean) | null = null;

export function registerPageExtractor(extract: () => PageContent): () => void {
  localPageExtractor = extract;
  return () => {
    if (localPageExtractor === extract) localPageExtractor = null;
  };
}

export function registerCitationRevealer(
  reveal: (pageUrl: string, text: string) => boolean,
): () => void {
  localCitationRevealer = reveal;
  return () => {
    if (localCitationRevealer === reveal) localCitationRevealer = null;
  };
}

export async function activeTabContext(): Promise<TabContext> {
  if (!isExtension())
    throw new Error("Chế độ xem trước. Cài extension để đọc nội dung tab.");
  if (typeof chrome.windows?.getCurrent !== "function") {
    // Content script: the background resolves the verified sender's tab.
    const result = (await chrome.runtime.sendMessage({
      type: "GET_TAB_CONTEXT",
    })) as Result<TabContext>;
    if (!result?.ok)
      throw new Error(result?.error || "Không lấy được ngữ cảnh tab.");
    return result.value;
  }
  const window = await chrome.windows.getCurrent();
  const [tab] = await chrome.tabs.query({ active: true, windowId: window.id });
  if (tab?.id === undefined) throw new Error("Không có tab đang hoạt động.");
  const result = (await chrome.runtime.sendMessage({
    type: "GET_TAB_CONTEXT",
    tabId: tab.id,
  })) as Result<TabContext>;
  if (!result?.ok)
    throw new Error(result?.error || "Không lấy được ngữ cảnh tab.");
  return result.value;
}
export async function extractPage(context: TabContext): Promise<PageContent> {
  if (typeof chrome.tabs?.sendMessage !== "function") {
    if (!localPageExtractor)
      throw new Error(
        "Hãy tải lại bài viết sau khi cài extension, rồi thử đọc trang.",
      );
    const page = localPageExtractor();
    if (page.url !== context.url)
      throw new Error("Trang đã thay đổi. Đọc lại nội dung trước khi gửi.");
    return page;
  }
  const result = (await chrome.tabs
    .sendMessage(
      context.tabId,
      { type: "EXTRACT_PAGE_CONTENT" },
      { frameId: context.frameId || 0 },
    )
    .catch(() => {
      throw new Error(
        "Hãy tải lại bài viết sau khi cài extension, rồi thử đọc trang.",
      );
    })) as Result<PageContent>;
  if (!result?.ok) throw new Error(result?.error || "Không đọc được trang.");
  if (result.value.url !== context.url)
    throw new Error("Trang đã thay đổi. Đọc lại nội dung trước khi gửi.");
  return result.value;
}
export function openOptions() {
  if (isExtension()) void chrome.runtime.openOptionsPage();
  else location.href = "../options/index.html";
}

export async function revealCitation(context: TabContext, text: string) {
  if (!isExtension())
    throw new Error("Cài extension để xem vị trí trên trang.");
  if (typeof chrome.tabs?.sendMessage !== "function") {
    if (
      !localCitationRevealer ||
      !localCitationRevealer(context.url, text)
    )
      throw new Error("Đoạn tham chiếu không còn trên trang.");
    return;
  }
  const result = (await chrome.tabs.sendMessage(
    context.tabId,
    { type: "REVEAL_CITATION", pageUrl: context.url, text },
    { frameId: context.frameId || 0 },
  )) as Result<null>;
  if (!result?.ok)
    throw new Error("Đoạn tham chiếu không còn trên trang.");
  await chrome.tabs.update(context.tabId, { active: true });
}
