/**
 * ChatMessageItem tests (FE-12) — markdown/GFM rendering, KaTeX math,
 * code block Copy, distinct notices (incomplete / interrupted / not-saved /
 * uncertainty), nullable token chips and inline citation link states.
 * (Spec assigns this file to FE-23; written now to lock FE-12 behavior.)
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  ChatMessageItem,
} from "@/extension/sidepanel/components/ChatMessageItem";
import { useChatStore, type ChatTurn } from "@/shared/stores/useChatStore";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

vi.mock("@/extension/sidepanel/streamRunner", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  retryTurn: vi.fn(),
  resolveCitation: vi.fn(async () => ({ found: false })),
  copyTurnText: vi.fn(async () => true),
}));

const RETRY_PARAMS = {
  sessionId: "session-1",
  tabId: 7,
  pageUrl: "https://a.example/post",
  pageTitle: "Post",
  pageContent: null,
  provider: "gemini",
  model: "gemini-3.5-flash-lite",
  privacyMode: false,
};

function baseTurn(overrides: Partial<ChatTurn> = {}): ChatTurn {
  return {
    id: "turn-1",
    role: "assistant",
    text: "",
    createdAt: "2026-12-08T00:00:00Z",
    streaming: false,
    citations: [],
    ...overrides,
  };
}

function userTurn(id: string, text: string, overrides: Partial<ChatTurn> = {}): ChatTurn {
  return baseTurn({ id, role: "user", text, ...overrides });
}

function seedConversation(turns: ChatTurn[]): void {
  useChatStore.setState({
    conversations: { "session-1": { conversationId: "c-1", turns } },
  });
}

beforeEach(() => {
  document.body.innerHTML = "";
  useChatStore.setState({ conversations: {}, runningStreams: {}, busyModal: null });
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("ChatMessageItem — markdown, KaTeX & code (FE-12 AC)", () => {
  it("renders GFM tables and code blocks with a Copy button", () => {
    render(
      <ChatMessageItem
        turn={baseTurn({ text: "| a | b |\n|---|---|\n| 1 | 2 |\n\n```ts\nconst x = 1;\n```" })}
        sessionId="session-1"
        tabId={7}
        retryParams={RETRY_PARAMS}
      />,
    );
    expect(document.querySelector("table")).not.toBeNull();
    expect(document.querySelector("[data-rh-code-block] pre")).not.toBeNull();
    expect(screen.getByRole("button", { name: "Copy code" })).toBeTruthy();
  });

  it("renders inline LaTeX math via KaTeX without raw dollar leakage", () => {
    render(
      <ChatMessageItem
        turn={baseTurn({ text: "Năng lượng $E = mc^2$ và $$\\int_0^\\infty e^{-x^2}\\,dx$$" })}
        sessionId="session-1"
        tabId={7}
        retryParams={RETRY_PARAMS}
      />,
    );
    expect(document.querySelector(".katex")).not.toBeNull();
  });

  it("leaves an unclosed math delimiter as raw text (dangling stream §4)", () => {
    render(
      <ChatMessageItem
        turn={baseTurn({ text: "Công thức $E = mc^2 và chưa đóng" })}
        sessionId="session-1"
        tabId={7}
        retryParams={RETRY_PARAMS}
      />,
    );
    expect(document.querySelector(".katex")).toBeNull();
    expect(screen.getByText(/E = mc\^2/)).toBeTruthy();
  });
});

describe("ChatMessageItem — distinct state notices (FE-12 AC)", () => {
  it("finish_reason length → incomplete notice (never auto-retried)", () => {
    render(
      <ChatMessageItem
        turn={baseTurn({ incomplete: true, finishReason: "length" })}
        sessionId="session-1"
        tabId={7}
        retryParams={RETRY_PARAMS}
      />,
    );
    expect(screen.getByText(/bị cắt trước khi hoàn thành/)).toBeTruthy();
  });

  it("silent disconnect → interrupted badge with a working Retry", () => {
    const turn = baseTurn({ interrupted: true, text: "một phần phản hồi" });
    seedConversation([userTurn("q-1", "câu hỏi"), turn]);
    render(<ChatMessageItem turn={turn} sessionId="session-1" tabId={7} retryParams={RETRY_PARAMS} />);
    expect(screen.getByText(/Mất kết nối/)).toBeTruthy();
    expect(screen.getByRole("button", { name: /Thử lại/ })).toBeTruthy();
  });

  it("PERSISTENCE_FAILED → Not saved + Copy rescue", async () => {
    const { copyTurnText } = await import("@/extension/sidepanel/streamRunner");
    render(
      <ChatMessageItem
        turn={baseTurn({ notSaved: true, text: "nội dung cần cứu" })}
        sessionId="session-1"
        tabId={7}
        retryParams={RETRY_PARAMS}
      />,
    );
    expect(screen.getByText(/Không lưu được/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Copy/ }));
    await vi.waitFor(() => expect(copyTurnText).toHaveBeenCalledWith("nội dung cần cứu"));
  });

  it("inline [UNCERTAIN] marker → amber verify-against-source badge", () => {
    render(
      <ChatMessageItem
        turn={baseTurn({ text: "Kết quả [UNCERTAIN] cần kiểm chứng." })}
        sessionId="session-1"
        tabId={7}
        retryParams={RETRY_PARAMS}
      />,
    );
    expect(screen.getByText(/chưa chắc chắn/)).toBeTruthy();
  });

  it("UPSTREAM_AI_ERROR renders the error banner with raw code + Retry", () => {
    render(
      <ChatMessageItem
        turn={baseTurn({ error: { code: "UPSTREAM_AI_ERROR", detail: "Upstream failed" } })}
        sessionId="session-1"
        tabId={7}
        retryParams={RETRY_PARAMS}
      />,
    );
    expect(screen.getByText("Upstream failed")).toBeTruthy();
    expect(screen.getByText(/UPSTREAM_AI_ERROR/)).toBeTruthy();
  });
});

describe("ChatMessageItem — tokens, citations & badges", () => {
  it("token chip renders only for non-null counters (contract §2.6)", () => {
    const { rerender } = render(
      <ChatMessageItem
        turn={baseTurn({ tokens: { total: null, input: null, output: null } })}
        sessionId="session-1"
        tabId={7}
        retryParams={RETRY_PARAMS}
      />,
    );
    expect(document.querySelector("[data-rh-token-chip]")).toBeNull();

    rerender(
      <ChatMessageItem
        turn={baseTurn({ tokens: { total: 42, input: 30, output: 12 } })}
        sessionId="session-1"
        tabId={7}
        retryParams={RETRY_PARAMS}
      />,
    );
    expect(document.querySelector("[data-rh-token-chip]")?.textContent).toContain("42 tokens");
  });

  it("inline citation link goes disabled with the missing-source tooltip", async () => {
    const { resolveCitation } = await import("@/extension/sidepanel/streamRunner");
    render(
      <ChatMessageItem
        turn={baseTurn({
          text: "Câu trả lời có trích dẫn [p-3] ở đây.",
          citations: [{ source_id: "p-3", text_snippet: "đoạn trích dẫn", is_grounded: true, confidence: null }],
        })}
        sessionId="session-1"
        tabId={7}
        retryParams={RETRY_PARAMS}
      />,
    );
    const link = screen.getByRole("button", { name: "Nguồn p-3" });
    expect(link.textContent).toBe("3");

    fireEvent.click(link);
    const missing = await screen.findByRole("button", { name: /không còn trên trang/ });
    expect((missing as HTMLButtonElement).disabled).toBe(true);
    expect(resolveCitation).toHaveBeenCalled();
  });

  it("citation marker without a matching BE event renders disabled", () => {
    render(
      <ChatMessageItem
        turn={baseTurn({ text: "Nguồn bịa [p-9] không có citation event." })}
        sessionId="session-1"
        tabId={7}
        retryParams={RETRY_PARAMS}
      />,
    );
    const link = screen.getByRole("button", { name: "Nguồn p-9" }) as HTMLButtonElement;
    expect(link.disabled).toBe(true);
  });

  it("ephemeral (Privacy-Mode) turn carries its per-turn badge", () => {
    render(
      <ChatMessageItem
        turn={baseTurn({ ephemeral: true, text: "turn không lưu" })}
        sessionId="session-1"
        tabId={7}
        retryParams={RETRY_PARAMS}
      />,
    );
    expect(screen.getByText(/Không lưu \(Privacy\)/)).toBeTruthy();
  });
});

describe("ChatMessageItem — Retry targets the right question (L9)", () => {
  const failed = (id: string) =>
    baseTurn({ id, error: { code: "UPSTREAM_AI_ERROR", detail: "Upstream lỗi" } });

  it("an OLDER failed answer retries ITS question, not the latest one", async () => {
    const { retryTurn } = await import("@/extension/sidepanel/streamRunner");
    const oldAnswer = failed("a-1");
    seedConversation([
      userTurn("q-1", "câu hỏi cũ"),
      oldAnswer,
      userTurn("q-2", "câu hỏi mới nhất"),
      baseTurn({ id: "a-2", text: "ok" }),
    ]);
    render(<ChatMessageItem turn={oldAnswer} sessionId="session-1" tabId={7} retryParams={RETRY_PARAMS} />);
    fireEvent.click(screen.getByRole("button", { name: /Thử lại/ }));
    expect(retryTurn).toHaveBeenCalledWith(
      RETRY_PARAMS,
      expect.objectContaining({ id: "q-1", text: "câu hỏi cũ" }),
    );
  });

  it("quick-action answers offer no Retry (their label is not a chat prompt)", () => {
    const answer = failed("a-1");
    seedConversation([
      userTurn("q-1", 'Giải thích: "đoạn văn"', { origin: "quick-action" }),
      answer,
    ]);
    render(<ChatMessageItem turn={answer} sessionId="session-1" tabId={7} retryParams={RETRY_PARAMS} />);
    expect(screen.getByText(/Upstream lỗi/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Thử lại/ })).toBeNull();
  });
});
