/**
 * FeedbackWidget tests (FE-14) — optimistic toggle, debounced single API
 * call, rating-only payloads, popover categorization, offline notice (NO
 * outbox per ADR-07), 404 hide, 422 chip reset, 429 countdown, and the
 * ChatMessageItem visibility matrix (privacy/not-saved/no-id → hidden).
 * `api` is mocked — no BE involved; debounce uses SHORT REAL timers.
 */
import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/shared/services/apiClient", () => {
  class ApiError extends Error {
    readonly status: number;
    readonly code: string;
    readonly field: string | null;
    readonly body: { detail: string; code: string; field?: string | null };
    readonly retryAfter?: number;
    constructor(
      status: number,
      body: { detail: string; code: string; field?: string | null },
      retryAfter?: number,
    ) {
      super(body.detail);
      this.status = status;
      this.code = body.code;
      this.body = body;
      this.field = body.field ?? null;
      this.retryAfter = retryAfter;
    }
  }
  return { api: vi.fn(), ApiError };
});

import { api } from "@/shared/services/apiClient";
import { FeedbackWidget } from "@/extension/sidepanel/components/FeedbackWidget";
import { ChatMessageItem } from "@/extension/sidepanel/components/ChatMessageItem";
import { useChatStore, type ChatTurn } from "@/shared/stores/useChatStore";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

const apiMock = vi.mocked(api);

const MESSAGE_ID = "0b9e6c1e-1111-4222-8333-444455556666";
const DEBOUNCE_MS = 15;

function mount(props: Partial<Parameters<typeof FeedbackWidget>[0]> = {}): void {
  render(<FeedbackWidget messageId={MESSAGE_ID} debounceMs={DEBOUNCE_MS} {...props} />);
}

/** Real-timer sleep inside act (debounce windows are tiny in tests). */
async function wait(ms = DEBOUNCE_MS + 40): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, ms));
  });
}

function upButton(): HTMLButtonElement {
  return screen.getByRole("button", { name: "Hữu ích" }) as HTMLButtonElement;
}
function downButton(): HTMLButtonElement {
  return screen.getByRole("button", { name: "Không hữu ích" }) as HTMLButtonElement;
}

function stubOnline(value: boolean): void {
  Object.defineProperty(navigator, "onLine", { configurable: true, value });
}

beforeEach(() => {
  apiMock.mockReset();
  apiMock.mockResolvedValue({});
});
afterEach(() => {
  cleanup();
  stubOnline(true);
});

describe("optimistic rating + debounced submission", () => {
  it("colors the thumb instantly and sends a rating-only payload (no reason/comment keys)", async () => {
    mount();
    fireEvent.click(upButton());
    expect(upButton().getAttribute("data-active")).toBe("true"); // optimistic

    await wait();
    expect(apiMock).toHaveBeenCalledTimes(1);
    const [path, options] = apiMock.mock.calls[0] as [string, { method: string; json: object }];
    expect(path).toBe("/ai/feedback");
    expect(options.method).toBe("POST");
    expect(options.json).toEqual({ message_id: MESSAGE_ID, rating: "helpful" });
    expect("report_reason" in options.json).toBe(false);
    expect("comment" in options.json).toBe(false);
  });

  it("collapses rapid multi-clicks into ONE trailing call with the final rating", async () => {
    mount();
    fireEvent.click(upButton());
    fireEvent.click(downButton());
    fireEvent.click(upButton());
    fireEvent.click(upButton());
    fireEvent.click(downButton());
    expect(apiMock).not.toHaveBeenCalled(); // nothing sent mid-burst

    await wait();
    expect(apiMock).toHaveBeenCalledTimes(1);
    expect((apiMock.mock.calls[0] as unknown[])[1]).toMatchObject({
      json: { message_id: MESSAGE_ID, rating: "unhelpful" },
    });
  });

  it("re-clicking the same thumb never duplicates the write", async () => {
    mount();
    fireEvent.click(upButton());
    await wait();
    expect(apiMock).toHaveBeenCalledTimes(1);
    fireEvent.click(upButton()); // same rating — atomic no-op
    await wait();
    expect(apiMock).toHaveBeenCalledTimes(1);
  });

  it("toggling unhelpful → helpful dismisses the popover and updates the record", async () => {
    mount();
    fireEvent.click(downButton());
    expect(screen.getByRole("dialog")).toBeTruthy();
    fireEvent.click(upButton()); // atomic switch
    expect(screen.queryByRole("dialog")).toBeNull();

    await wait();
    expect(apiMock).toHaveBeenCalledTimes(1);
    expect((apiMock.mock.calls[0] as unknown[])[1]).toMatchObject({
      json: { rating: "helpful" },
    });
  });
});

describe("report popover", () => {
  it("thumbs down opens the popover; submit sends the canonical reason + comment", async () => {
    mount();
    fireEvent.click(downButton());
    fireEvent.click(screen.getByRole("button", { name: /không có trong nguồn/i }));
    fireEvent.change(screen.getByLabelText("Nhận xét chi tiết"), {
      target: { value: "Số liệu 2023 không tồn tại trong bài." },
    });
    fireEvent.click(screen.getByRole("button", { name: "Gửi báo cáo" }));

    await wait();
    expect(apiMock).toHaveBeenCalledTimes(1);
    expect((apiMock.mock.calls[0] as unknown[])[1]).toMatchObject({
      json: {
        message_id: MESSAGE_ID,
        rating: "unhelpful",
        report_reason: "hallucination",
        comment: "Số liệu 2023 không tồn tại trong bài.",
      },
    });
  });

  it("closing the popover keeps the optimistic rating-only submission", async () => {
    mount();
    fireEvent.click(downButton());
    fireEvent.click(screen.getByRole("button", { name: "Đóng báo cáo" }));

    await wait();
    expect(apiMock).toHaveBeenCalledTimes(1);
    const payload = (apiMock.mock.calls[0] as unknown[])[1] as { json: Record<string, unknown> };
    expect(payload.json.rating).toBe("unhelpful");
    expect("report_reason" in payload.json).toBe(false);
  });

  it("422 VALIDATION_ERROR resets the chip selection with an inline message", async () => {
    apiMock.mockRejectedValueOnce(
      new (await import("@/shared/services/apiClient")).ApiError(
        422,
        { detail: "bad enum", code: "VALIDATION_ERROR", field: "report_reason" },
      ),
    );
    mount();
    fireEvent.click(downButton());
    fireEvent.click(screen.getByRole("button", { name: /Không chính xác/i }));
    fireEvent.click(screen.getByRole("button", { name: "Gửi báo cáo" }));
    await wait();

    expect(screen.getByRole("alert").textContent).toMatch(/report_reason/);
    expect(
      (screen.getByRole("button", { name: /Không chính xác/i }).getAttribute("aria-pressed")),
    ).toBe("false"); // chips reset to the canonical list
  });
});

describe("failure surfaces", () => {
  it("offline: inline sync notice, ZERO API calls, nothing queued (ADR-07)", async () => {
    stubOnline(false);
    mount();
    fireEvent.click(upButton());
    await wait();

    expect(apiMock).not.toHaveBeenCalled();
    const notice = screen.getByText(/Đánh giá sẽ đồng bộ khi bạn trực tuyến lại/);
    expect(notice).toBeTruthy();
    // Reconnect does NOT auto-submit (FR-ERR-04) — nothing fires later.
    stubOnline(true);
    await wait();
    expect(apiMock).not.toHaveBeenCalled();
  });

  it("404 MESSAGE_NOT_FOUND hides the widget entirely", async () => {
    apiMock.mockRejectedValueOnce(
      new (await import("@/shared/services/apiClient")).ApiError(404, {
        detail: "gone",
        code: "MESSAGE_NOT_FOUND",
      }),
    );
    mount();
    fireEvent.click(upButton());
    await wait();
    expect(screen.queryByRole("button", { name: "Hữu ích" })).toBeNull();
  });

  it("429 disables with a countdown and re-enables automatically", async () => {
    apiMock.mockRejectedValueOnce(
      new (await import("@/shared/services/apiClient")).ApiError(
        429,
        { detail: "slow down", code: "RATE_LIMIT_EXCEEDED" },
        1,
      ),
    );
    mount();
    fireEvent.click(upButton());
    await wait();
    expect(downButton().disabled).toBe(true);
    expect(screen.getByText(/Vui lòng chờ 1s/)).toBeTruthy();

    await wait(1100); // countdown reaches zero on its own
    expect(downButton().disabled).toBe(false);
    expect(document.querySelector("[data-rh-feedback-cooldown]")).toBeNull();
  });
});

describe("ChatMessageItem visibility matrix + store capture", () => {
  function baseTurn(overrides: Partial<ChatTurn> = {}): ChatTurn {
    return {
      id: "turn-1",
      role: "assistant",
      text: "Câu trả lời.",
      createdAt: "2026-12-08T00:00:00Z",
      streaming: false,
      citations: [],
      ...overrides,
    };
  }

  function renderItem(turn: ChatTurn): void {
    render(
      <ChatMessageItem
        turn={turn}
        sessionId="session-1"
        tabId={7}
        retryParams={{
          sessionId: "session-1",
          tabId: 7,
          pageUrl: "https://a.example/post",
          pageTitle: "Post",
          pageContent: null,
          provider: "gemini",
          model: "gemini-3.5-flash-lite",
          privacyMode: false,
        }}
      />,
    );
  }

  it("renders the widget for a completed turn WITH a message_id", () => {
    renderItem(baseTurn({ messageId: MESSAGE_ID }));
    expect(screen.getByRole("button", { name: "Hữu ích" })).toBeTruthy();
  });

  it("hides for privacy (ephemeral), not-saved, error, interrupted, streaming and id-less turns", () => {
    const cases: Array<[Partial<ChatTurn>]> = [
      [{ messageId: MESSAGE_ID, ephemeral: true }], // Privacy Mode
      [{ messageId: MESSAGE_ID, notSaved: true }], // PERSISTENCE_FAILED
      [{ messageId: MESSAGE_ID, error: { code: "UPSTREAM_AI_ERROR", detail: "x" } }],
      [{ messageId: MESSAGE_ID, interrupted: true }],
      [{ messageId: MESSAGE_ID, streaming: true }],
      [{}], // never received `done` → no id
    ];
    for (const [overrides] of cases) {
      renderItem(baseTurn(overrides));
      expect(screen.queryByRole("button", { name: "Hữu ích" })).toBeNull();
      cleanup();
    }
  });

  it("useChatStore.finishTurn captures done.message_id on the turn", () => {
    useChatStore.setState({ conversations: {}, runningStreams: {}, busyModal: null });
    const turn = useChatStore.getState().addAssistantTurn("s1", false);
    useChatStore.getState().appendTokens("s1", turn.id, "xin chào");
    useChatStore.getState().finishTurn("s1", turn.id, {
      message_id: MESSAGE_ID,
      finish_reason: "stop",
      provider: "gemini",
      model: "gemini-3.5-flash-lite",
      total_tokens: 5,
      input_tokens: 3,
      output_tokens: 2,
      is_grounded: true,
      uncertainty_flag: false,
      grounding_notes: null,
    });
    expect(useChatStore.getState().getConversation("s1").turns[0].messageId).toBe(MESSAGE_ID);
  });

  it("failTurn (PERSISTENCE_FAILED) leaves the turn without a message id", () => {
    useChatStore.setState({ conversations: {}, runningStreams: {}, busyModal: null });
    const turn = useChatStore.getState().addAssistantTurn("s2", false);
    useChatStore.getState().failTurn("s2", turn.id, {
      code: "PERSISTENCE_FAILED",
      detail: "not saved",
    });
    const stored = useChatStore.getState().getConversation("s2").turns[0];
    expect(stored.notSaved).toBe(true);
    expect(stored.messageId).toBeUndefined();
  });
});
