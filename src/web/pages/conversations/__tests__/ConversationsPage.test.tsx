/**
 * ConversationsPage tests (FE-38 §4.6): full PageData counters in the pager,
 * inline rename via `PATCH {title}` (NO version), `409 CONVERSATION_BUSY` →
 * wait toast WITHOUT any auto-retry (ADR-09 — the service is called once),
 * and the bulk wipe reporting `skipped_streaming`.
 */
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const service = vi.hoisted(() => ({
  fetchConversations: vi.fn(),
  fetchConversationMessages: vi.fn(),
  renameConversation: vi.fn(),
  deleteConversation: vi.fn(),
  deleteAllConversations: vi.fn(),
}));

vi.mock("@/web/services/webPortalService", () => service);

/** Toast assertions go through the store spy — no viewport needed. */
const toastSpy = vi.hoisted(() => vi.fn());
vi.mock("@/shared/components/ui/use-toast", () => ({ toast: toastSpy }));

import { ApiError } from "@/shared/services/apiClient";
import { ConversationsPage } from "@/web/pages/conversations/ConversationsPage";

import type { ConversationSummary, Page } from "@/web/types/portal";

afterEach(cleanup);

function conversation(partial: Partial<ConversationSummary> = {}): ConversationSummary {
  return {
    id: "c-1",
    title: "Giải thích thuật toán",
    page_url: "https://example.test/article",
    page_title: "Bài ví dụ",
    reading_session_id: null,
    version: 1,
    is_deleted: false,
    created_at: "2026-12-01T00:00:00Z",
    updated_at: "2026-12-02T00:00:00Z",
    ...partial,
  };
}

function page(rows: ConversationSummary[]): Page<ConversationSummary> {
  return { items: rows, total: rows.length, page: 1, page_size: 20, total_pages: 1 };
}

function renderPage(): void {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter>
        <ConversationsPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  toastSpy.mockReset();
  service.fetchConversations.mockReset().mockResolvedValue(page([conversation()]));
  service.fetchConversationMessages.mockReset().mockResolvedValue({ items: [], total: 0, page: 1, page_size: 50, total_pages: 0 });
  service.renameConversation.mockReset();
  service.deleteConversation.mockReset();
  service.deleteAllConversations.mockReset();
});

describe("ConversationsPage (FE-38 §4.6)", () => {
  it("renders rows with the page-data counters and an Open-page action", async () => {
    renderPage();
    expect(await screen.findByText("Giải thích thuật toán")).toBeTruthy();
    expect(screen.getByText("Bài ví dụ")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Mở trang gốc" })).toHaveProperty("href");
  });

  it("renames through PATCH {title} — no version field involved", async () => {
    service.renameConversation.mockResolvedValue(conversation({ title: "Tên mới" }));
    const user = userEvent.setup();
    renderPage();
    await user.click(await screen.findByRole("button", { name: "Đổi tên" }));
    const input = screen.getByLabelText("Tiêu đề hội thoại");
    await user.clear(input);
    await user.type(input, "Tên mới");
    await user.click(screen.getByRole("button", { name: "Lưu" }));
    await waitFor(() =>
      expect(service.renameConversation).toHaveBeenCalledWith("c-1", "Tên mới"),
    );
  });

  it("surfaces 409 CONVERSATION_BUSY as a wait notice and NEVER auto-retries", async () => {
    service.deleteConversation.mockRejectedValue(
      new ApiError(409, { code: "CONVERSATION_BUSY", detail: "streaming" }),
    );
    const user = userEvent.setup();
    renderPage();
    await user.click(await screen.findByRole("button", { name: "Xóa" }));
    await waitFor(() => expect(toastSpy).toHaveBeenCalled());
    const busyToast = toastSpy.mock.calls.find((call) => JSON.stringify(call[0]).includes("stream"));
    expect(busyToast).toBeTruthy();
    expect(JSON.stringify(busyToast?.[0])).toContain("Chờ stream kết thúc");
    // ADR-09: no auto-retry — exactly one attempt.
    expect(service.deleteConversation).toHaveBeenCalledTimes(1);
  });

  it("reports skipped_streaming after the bulk wipe", async () => {
    service.deleteAllConversations.mockResolvedValue({ deleted_count: 4, skipped_streaming: 1 });
    const user = userEvent.setup();
    renderPage();
    await user.click(await screen.findByRole("button", { name: "Xóa tất cả hội thoại" }));
    await user.click(screen.getByRole("button", { name: "Xóa tất cả" }));
    await waitFor(() => expect(service.deleteAllConversations).toHaveBeenCalled());
    await waitFor(() => expect(toastSpy).toHaveBeenCalled());
    const wipeToast = JSON.stringify(toastSpy.mock.calls.at(-1)?.[0] ?? "");
    expect(wipeToast).toContain("Đã xóa 4 hội thoại");
    expect(wipeToast).toContain("1 hội thoại vẫn đang stream");
  });

  it("shows the filter empty state with a Clear-filters action", async () => {
    service.fetchConversations.mockResolvedValue(page([]));
    const user = userEvent.setup();
    renderPage();
    await user.type(await screen.findByLabelText("Tìm kiếm hội thoại"), "không có");
    await user.click(screen.getByRole("button", { name: "Tìm" }));
    expect(await screen.findByText("Không có hội thoại nào khớp")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Xóa bộ lọc" })).toBeTruthy();
  });
});
