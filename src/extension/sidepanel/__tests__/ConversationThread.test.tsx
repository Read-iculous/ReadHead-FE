/**
 * ConversationThread tests (FE-27) — newest-page-first load rendered
 * chronological, scroll-up load-more (older desc pages prepend, skeleton
 * shows), and the 404 tombstone path (onNotFound). `api` is mocked.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/shared/services/apiClient", () => {
  class ApiError extends Error {
    readonly status: number;
    readonly code: string;
    readonly field: string | null;
    constructor(status: number, body: { detail: string; code: string }) {
      super(body.detail);
      this.name = "ApiError";
      this.status = status;
      this.code = body.code;
      this.field = null;
    }
  }
  return { api: vi.fn(), apiEnvelope: vi.fn(), ApiError };
});

import { ApiError, api } from "@/shared/services/apiClient";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { ConversationThread } from "@/extension/sidepanel/components/ConversationThread";
import { act } from "react";

const apiMock = vi.mocked(api);

async function flush(): Promise<void> {
  await act(async () => {
    for (let i = 0; i < 8; i += 1) await Promise.resolve();
  });
}

interface Msg {
  id: string;
  sender_role: string;
  content: string;
  provider_used: string | null;
  model_used: string | null;
  created_at: string;
}

function msg(id: string, role: "user" | "assistant", content: string): Msg {
  return {
    id,
    sender_role: role,
    content,
    provider_used: null,
    model_used: null,
    created_at: "2026-12-01T10:00:00Z",
  };
}

function page(items: Msg[], page: number, totalPages: number) {
  return { items, total: items.length * totalPages, page, page_size: 50, total_pages: totalPages };
}

function mount(overrides: Partial<Parameters<typeof ConversationThread>[0]> = {}) {
  const onNotFound = vi.fn();
  render(
    <ConversationThread
      conversationId="c-1"
      title="Hội thoại A"
      onClose={() => undefined}
      onNotFound={onNotFound}
      {...overrides}
    />,
  );
  return { onNotFound };
}

beforeEach(() => {
  vi.clearAllMocks();
});
afterEach(() => {
  cleanup();
});

describe("ConversationThread", () => {
  it("renders the newest page chronological and marks the thread head", async () => {
    // BE returns desc (newest first); the component reverses it.
    apiMock.mockResolvedValue(page([msg("m3", "assistant", "Trả lời"), msg("m2", "user", "Hỏi")], 1, 1));
    mount();

    const list = await screen.findByLabelText("Hội thoại: Hội thoại A");
    const messages = list.querySelectorAll("[data-rh-thread-message]");
    expect(messages).toHaveLength(2);
    expect(messages[0].getAttribute("data-rh-thread-message")).toBe("user");
    expect(messages[0].textContent).toContain("Hỏi");
    expect(messages[1].textContent).toContain("Trả lời");
    expect(screen.getByText("Đầu hội thoại")).toBeTruthy();
  });

  it("scrolling to the top loads the OLDER page and prepends it", async () => {
    apiMock.mockImplementation(async (_path: string, options?: { query?: Record<string, unknown> }) => {
      if (options?.query?.page === 2) {
        return page([msg("m1", "user", "Tin đầu tiên")], 2, 2);
      }
      return page([msg("m3", "assistant", "Trả lời"), msg("m2", "user", "Hỏi")], 1, 2);
    });
    mount();
    await flush();

    const scrollEl = document.querySelector("[data-rh-thread-scroll]") as HTMLElement;
    expect(scrollEl).toBeTruthy();
    fireEvent.scroll(scrollEl, { target: { scrollTop: 0 } });
    await flush();

    expect(apiMock).toHaveBeenCalledWith(
      "/conversations/c-1/messages",
      expect.objectContaining({ query: expect.objectContaining({ page: 2, order: "desc" }) }),
    );
    const messages = document.querySelectorAll("[data-rh-thread-message]");
    expect(messages).toHaveLength(3);
    expect(messages[0].textContent).toContain("Tin đầu tiên");
  });

  it("404 CONVERSATION_NOT_FOUND hands over to onNotFound", async () => {
    apiMock.mockRejectedValue(new ApiError(404, { code: "CONVERSATION_NOT_FOUND", detail: "gone" }));
    const { onNotFound } = mount();

    await waitFor(() => expect(onNotFound).toHaveBeenCalledWith("c-1"));
    expect(document.querySelector("[data-rh-thread-messages]")).toBeNull();
  });

  it("shows a retryable error banner for non-404 failures", async () => {
    apiMock.mockRejectedValue(new ApiError(500, { code: "INTERNAL", detail: "boom" }));
    mount();

    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(screen.queryByText("Đầu hội thoại")).toBeNull();
  });
});
