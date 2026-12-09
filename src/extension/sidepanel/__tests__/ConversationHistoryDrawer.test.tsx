/**
 * ConversationHistoryDrawer tests (FE-27) — list rendering + open handoff,
 * inline rename (validation, success, tombstoned 404), delete mapping
 * (success / 409 busy keeps the row / active-conversation callback) and the
 * FR-HIS-10 bulk-wipe dialog (scope + backup disclosure, focus trap, Esc).
 * `api`/`apiEnvelope` are mocked — no BE involved.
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

import { ApiError, api, apiEnvelope } from "@/shared/services/apiClient";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { ConversationHistoryDrawer } from "@/extension/sidepanel/components/ConversationHistoryDrawer";
import type { ConversationHistoryItem } from "@/shared/services/conversationHistoryService";
import { act } from "react";

const apiMock = vi.mocked(api);
const apiEnvelopeMock = vi.mocked(apiEnvelope);

async function flush(): Promise<void> {
  await act(async () => {
    for (let i = 0; i < 8; i += 1) await Promise.resolve();
  });
}

function item(overrides: Partial<ConversationHistoryItem> = {}): ConversationHistoryItem {
  return {
    id: "c-1",
    title: "Hội thoại A",
    page_url: "https://x.test/a",
    page_title: "Bài A",
    reading_session_id: "rs-1",
    version: 1,
    created_at: "2026-12-01T10:00:00Z",
    updated_at: "2026-12-01T11:00:00Z",
    ...overrides,
  };
}

function pageData(items: ConversationHistoryItem[], totalPages = 1) {
  return { items, total: items.length, page: 1, page_size: 20, total_pages: totalPages };
}

function mount(overrides: Partial<Parameters<typeof ConversationHistoryDrawer>[0]> = {}): void {
  render(
    <ConversationHistoryDrawer
      open
      activeConversationId={null}
      onClose={() => undefined}
      onOpenConversation={() => undefined}
      onActiveConversationDeleted={() => undefined}
      {...overrides}
    />,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
});
afterEach(() => {
  cleanup();
});

describe("ConversationHistoryDrawer — list + open handoff", () => {
  it("renders rows from GET /conversations and opens the picked conversation", async () => {
    apiMock.mockResolvedValue(pageData([item(), item({ id: "c-2", title: "Hội thoại B" })]));
    const onOpen = vi.fn();
    mount({ onOpenConversation: onOpen });
    await flush();

    expect(await screen.findByText("Hội thoại A")).toBeTruthy();
    expect(screen.getByText("Hội thoại B")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Mở hội thoại: Hội thoại A" }));
    expect(onOpen).toHaveBeenCalledTimes(1);
    expect(onOpen.mock.calls[0][0].id).toBe("c-1");
  });

  it("shows the empty state when the account has no conversations", async () => {
    apiMock.mockResolvedValue(pageData([]));
    mount();
    expect(await screen.findByText(/Chưa có hội thoại nào/)).toBeTruthy();
  });

  it("debounces the search field into a server query", async () => {
    apiMock.mockResolvedValue(pageData([]));
    mount();
    await flush();
    apiMock.mockClear();

    fireEvent.change(screen.getByLabelText("Tìm hội thoại"), { target: { value: "quiz" } });
    await waitFor(
      () => {
        expect(apiMock).toHaveBeenCalledWith(
          "/conversations",
          expect.objectContaining({ query: expect.objectContaining({ search: "quiz" }) }),
        );
      },
      { timeout: 1500 },
    );
  });
});

describe("ConversationHistoryDrawer — rename", () => {
  it("renames inline via PATCH and shows the new title", async () => {
    apiMock.mockImplementation(async (path: string) => {
      if (path === "/conversations") return pageData([item()]);
      if (path === "/conversations/c-1") return item({ title: "Tiêu đề mới", version: 2 });
      throw new Error("unexpected path");
    });
    mount();
    await screen.findByText("Hội thoại A");

    fireEvent.click(screen.getByRole("button", { name: "Đổi tên hội thoại: Hội thoại A" }));
    fireEvent.change(screen.getByLabelText("Tiêu đề hội thoại"), { target: { value: "Tiêu đề mới" } });
    fireEvent.click(screen.getByRole("button", { name: "Lưu" }));
    await flush();

    expect(apiMock).toHaveBeenCalledWith(
      "/conversations/c-1",
      expect.objectContaining({ method: "PATCH", json: { title: "Tiêu đề mới" } }),
    );
    expect(await screen.findByText("Tiêu đề mới")).toBeTruthy();
  });

  it("rejects titles outside 1..255 client-side without any PATCH", async () => {
    apiMock.mockResolvedValue(pageData([item()]));
    mount();
    await screen.findByText("Hội thoại A");

    fireEvent.click(screen.getByRole("button", { name: "Đổi tên hội thoại: Hội thoại A" }));
    fireEvent.change(screen.getByLabelText("Tiêu đề hội thoại"), { target: { value: "x".repeat(256) } });
    fireEvent.click(screen.getByRole("button", { name: "Lưu" }));
    await flush();

    expect(screen.getByRole("alert").textContent).toContain("1 đến 255 ký tự");
    expect(apiMock).not.toHaveBeenCalledWith("/conversations/c-1", expect.anything());
  });

  it("on 404 (tombstoned elsewhere) shows the notice and refreshes the list", async () => {
    apiMock.mockImplementation(async (path: string, options?: { method?: string }) => {
      if (path === "/conversations") return pageData([item()]);
      if (path === "/conversations/c-1" && options?.method === "PATCH") {
        throw new ApiError(404, { code: "CONVERSATION_NOT_FOUND", detail: "gone" });
      }
      throw new Error("unexpected");
    });
    mount();
    await screen.findByText("Hội thoại A");
    const listCalls = apiMock.mock.calls.filter(([p]) => p === "/conversations").length;

    fireEvent.click(screen.getByRole("button", { name: "Đổi tên hội thoại: Hội thoại A" }));
    fireEvent.change(screen.getByLabelText("Tiêu đề hội thoại"), { target: { value: "Đổi" } });
    fireEvent.click(screen.getByRole("button", { name: "Lưu" }));
    await flush();

    expect(screen.getByRole("status").textContent).toContain("đã bị xóa trên thiết bị khác");
    expect(apiMock.mock.calls.filter(([p]) => p === "/conversations").length).toBeGreaterThan(listCalls);
  });
});

describe("ConversationHistoryDrawer — delete", () => {
  it("removes the row on 204 and notifies when it was the ACTIVE conversation", async () => {
    apiMock.mockImplementation(async (path: string, options?: { method?: string }) => {
      if (path === "/conversations") return pageData([item(), item({ id: "c-2", title: "B" })]);
      if (path === "/conversations/c-1" && options?.method === "DELETE") return undefined;
      throw new Error("unexpected");
    });
    const onActiveDeleted = vi.fn();
    mount({ activeConversationId: "c-1", onActiveConversationDeleted: onActiveDeleted });
    await screen.findByText("Hội thoại A");

    fireEvent.click(screen.getByRole("button", { name: "Xóa hội thoại: Hội thoại A" }));
    await flush();

    expect(screen.queryByText("Hội thoại A")).toBeNull();
    expect(onActiveDeleted).toHaveBeenCalledWith("c-1");
  });

  it("409 CONVERSATION_BUSY keeps the row and explains the wait", async () => {
    apiMock.mockImplementation(async (path: string, options?: { method?: string }) => {
      if (path === "/conversations") return pageData([item()]);
      if (path === "/conversations/c-1" && options?.method === "DELETE") {
        throw new ApiError(409, { code: "CONVERSATION_BUSY", detail: "streaming" });
      }
      throw new Error("unexpected");
    });
    mount();
    await screen.findByText("Hội thoại A");

    fireEvent.click(screen.getByRole("button", { name: "Xóa hội thoại: Hội thoại A" }));
    await flush();

    expect(screen.getByRole("status").textContent).toContain("đang stream");
    expect(screen.getByText("Hội thoại A")).toBeTruthy();
  });
});

describe("ConversationHistoryDrawer — bulk wipe (FR-HIS-10)", () => {
  it("shows the scope + backup disclosure, wipes and reports the counts", async () => {
    apiMock.mockResolvedValue(pageData([item()]));
    apiEnvelopeMock.mockResolvedValue({
      status: 200,
      data: { deleted_count: 3, skipped_streaming: 1 },
      message: null,
    });
    mount();
    await flush();

    fireEvent.click(screen.getByRole("button", { name: "Xóa tất cả hội thoại…" }));
    const dialog = screen.getByRole("dialog", { name: "Xóa tất cả hội thoại" });
    expect(dialog.getAttribute("aria-modal")).toBe("true");
    expect(screen.getByText(/tất cả hội thoại trên mọi thiết bị/)).toBeTruthy();
    expect(screen.getByText(/Lịch sử đọc/)).toBeTruthy();
    expect(screen.getByText(/bản sao lưu mã hóa/)).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: /^Xóa tất cả hội thoại$/ }));
    await flush();

    expect(apiEnvelopeMock).toHaveBeenCalledWith("/conversations", expect.objectContaining({ method: "DELETE" }));
    expect(screen.getByText(/Đã xóa 3 hội thoại/)).toBeTruthy();
    expect(screen.getByText(/1 hội thoại vẫn đang stream/)).toBeTruthy();
  });

  it("traps focus, closes on Esc and returns focus to the opener", async () => {
    apiMock.mockResolvedValue(pageData([item()]));
    apiEnvelopeMock.mockResolvedValue({ status: 200, data: { deleted_count: 0, skipped_streaming: 0 }, message: null });
    mount();
    await flush();

    fireEvent.click(screen.getByRole("button", { name: "Xóa tất cả hội thoại…" }));
    const dialog = screen.getByRole("dialog", { name: "Xóa tất cả hội thoại" });

    // Tab on the LAST focusable cycles back to the first (no dead end).
    const confirm = screen.getByRole("button", { name: /^Xóa tất cả hội thoại$/ });
    confirm.focus();
    fireEvent.keyDown(dialog, { key: "Tab" });
    expect(document.activeElement).not.toBe(confirm);
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Hủy" }));

    fireEvent.keyDown(dialog, { key: "Escape" });
    await flush();
    expect(screen.queryByRole("dialog")).toBeNull();
    const trigger = screen.getByRole("button", { name: /Xóa tất cả hội thoại/ });
    expect(document.activeElement).toBe(trigger);
  });
});
