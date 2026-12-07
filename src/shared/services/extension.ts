import { isExtension } from "./config";
import type { PageContent, Result, TabContext } from "@/shared/types/messages";

export async function activeTabContext(): Promise<TabContext> {
  if (!isExtension())
    throw new Error("Chế độ xem trước. Cài extension để đọc nội dung tab.");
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
  const result = (await chrome.tabs.sendMessage(
    context.tabId,
    { type: "REVEAL_CITATION", pageUrl: context.url, text },
    { frameId: context.frameId || 0 },
  )) as Result<null>;
  if (!result?.ok)
    throw new Error(result?.error || "Đoạn tham chiếu không còn trên trang.");
  await chrome.tabs.update(context.tabId, { active: true });
}
