import { beforeEach, expect, it } from "vitest";
import { useWorkspaceStore } from "./workspaceStore";
const context = {
  tabId: 1,
  windowId: 1,
  readingSessionId: "tab-a",
  url: "https://example.com/article",
  title: "Article",
};
beforeEach(() => useWorkspaceStore.getState().reset("user-a"));
it("keeps identical URLs in different tabs isolated, including late stream updates", () => {
  const store = useWorkspaceStore.getState();
  store.ensure("a", context);
  store.ensure("b", { ...context, tabId: 2, readingSessionId: "tab-b" });
  store.update("a", (space) => ({
    ...space,
    draft: "Question in A",
    conversationId: "conversation-a",
  }));
  store.update("b", (space) => ({ ...space, draft: "Question in B" }));
  store.update("a", (space) => ({
    ...space,
    turns: [
      {
        id: "late",
        role: "assistant",
        text: "Late response in A",
        status: "done",
        citations: [],
      },
    ],
  }));
  expect(useWorkspaceStore.getState().spaces.b.draft).toBe("Question in B");
  expect(useWorkspaceStore.getState().spaces.b.turns).toEqual([]);
  expect(useWorkspaceStore.getState().spaces.b.conversationId).toBeUndefined();
});
it("purges drafts, context and messages when selecting another user", () => {
  const store = useWorkspaceStore.getState();
  store.ensure("a", context);
  store.update("a", (space) => ({
    ...space,
    draft: "Private previous-user draft",
  }));
  store.reset("user-b");
  store.update("a", (space) => ({ ...space, draft: "late response" }));
  expect(useWorkspaceStore.getState().spaces).toEqual({});
});
