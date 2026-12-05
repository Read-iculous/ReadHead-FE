import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { useReadingWorkspace } from "./useReadingWorkspace";
import { useWorkspaceStore } from "@/shared/stores/workspaceStore";
import { useAuthStore } from "@/shared/stores/authStore";
import type { Settings } from "@/shared/types/api";
import { api } from "@/shared/services/apiClient";
import { streamAI } from "@/shared/services/sseStreamReader";
import type { Conversation } from "@/shared/types/api/library";
vi.mock("@/shared/services/extension", () => ({
  activeTabContext: vi.fn().mockResolvedValue({
    tabId: 1,
    windowId: 1,
    url: "https://example.com",
    title: "Article",
    readingSessionId: "tab-a",
  }),
  extractPage: vi.fn(),
}));
vi.mock("@/shared/services/config", () => ({ isExtension: () => false }));
vi.mock("@/shared/services/apiClient", () => ({
  api: vi.fn(),
  ApiError: class extends Error {},
}));
vi.mock("@/shared/services/sseStreamReader", () => ({
  streamAI: vi.fn().mockResolvedValue(undefined),
}));
const settings = { privacy_mode_enabled: false } as Settings;
beforeEach(() => {
  vi.clearAllMocks();
  useWorkspaceStore.getState().reset(null);
  useAuthStore.setState({
    ready: true,
    session: { userId: "user-a", identity: "identity-a" },
  });
});
async function workspace() {
  const hook = renderHook(() => useReadingWorkspace(settings));
  await waitFor(() => expect(hook.result.current.space).toBeDefined());
  act(() =>
    hook.result.current.edit({
      selection: "Example selected article text",
      draft: "Explain",
    }),
  );
  return hook;
}
it("fails closed when privacy preflight is unavailable", async () => {
  vi.mocked(api).mockRejectedValue(new Error("Privacy unavailable"));
  const hook = await workspace();
  await act(async () => {
    await hook.result.current.send();
  });
  expect(streamAI).not.toHaveBeenCalled();
  expect(hook.result.current.space?.draft).toBe("Explain");
  expect(hook.result.current.error).toBeInstanceOf(Error);
  hook.unmount();
});
it("requires explicit confirmation before bypassing a sensitive-content block", async () => {
  vi.mocked(api).mockResolvedValue({
    data: { blocked_by_policy: true, redacted_preview: "[redacted]" },
  });
  const hook = await workspace();
  await act(async () => {
    await hook.result.current.send();
  });
  expect(streamAI).not.toHaveBeenCalled();
  expect(hook.result.current.blocked).not.toBeNull();
  await act(async () => {
    await hook.result.current.overrideBlocked();
  });
  expect(streamAI).toHaveBeenCalledTimes(1);
  expect(vi.mocked(streamAI).mock.calls[0][0]).toMatchObject({
    bypass_protection: true,
    tab_id: 1,
  });
  hook.unmount();
  useWorkspaceStore.getState().reset(null);
});
const savedConversation: Conversation = {
  id: "conversation-a",
  title: "Saved",
  page_url: "https://example.com",
  page_title: "Article",
  reading_session_id: "old-session",
  version: 1,
  is_deleted: false,
  created_at: "2026-12-05T00:00:00Z",
  updated_at: "2026-12-05T00:00:00Z",
};
it("explicitly binds a saved conversation to the source tab before resuming", async () => {
  vi.mocked(api).mockImplementation(async (path) =>
    path.includes("/messages")
      ? {
          data: {
            items: [
              {
                id: "answer-a",
                sender_role: "assistant",
                content: "Saved answer",
              },
            ],
          },
        }
      : { data: {} },
  );
  const hook = await workspace();
  await act(async () => {
    await hook.result.current.resumeConversation(savedConversation);
  });
  expect(api).toHaveBeenCalledWith(
    "/ai/conversations/conversation-a/bind",
    expect.objectContaining({
      method: "POST",
      json: { page_url: "https://example.com", reading_session_id: "tab-a" },
    }),
  );
  expect(hook.result.current.space?.conversationId).toBe("conversation-a");
  expect(hook.result.current.space?.turns[0]).toMatchObject({
    text: "Saved answer",
    persistedMessageId: "answer-a",
  });
  hook.unmount();
});
it("refuses conversation rebinding when its URL belongs to another page", async () => {
  const hook = await workspace();
  await expect(
    hook.result.current.resumeConversation({
      ...savedConversation,
      page_url: "https://other.example",
    }),
  ).rejects.toThrow("đúng bài viết");
  expect(api).not.toHaveBeenCalled();
  expect(hook.result.current.space?.conversationId).toBeUndefined();
  hook.unmount();
});
