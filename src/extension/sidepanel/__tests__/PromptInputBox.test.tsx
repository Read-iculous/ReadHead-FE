/**
 * PromptInputBox tests (F04-C7 — validation 14/12): the composer consumes
 * the draft ONLY when the turn really started — at stream start via
 * `hooks.onStarted` (G1) or when `onSubmit` resolves true.
 * A blocked turn (preflight, BE 422 handshake, master off) keeps BOTH the
 * composer text and the persisted draft so the user edits and re-sends.
 * draftRecoveryService is mocked — no storage involved.
 */
import { act } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { PromptInputBox } from "@/extension/sidepanel/components/PromptInputBox";
import { useTabContextStore } from "@/shared/stores/useTabContextStore";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

const deleteDraftMock = vi.fn(async () => undefined);
const scheduleDraftSaveMock = vi.fn(async () => undefined);

vi.mock("@/shared/services/draftRecoveryService", () => ({
  deleteDraft: (...args: unknown[]) => deleteDraftMock(...(args as [])),
  scheduleDraftSave: (...args: unknown[]) => scheduleDraftSaveMock(...(args as [])),
}));

const TAB_PAGE_URL = "https://a.example/post";

function resetComposer(draft: string): void {
  useTabContextStore.setState({
    draft,
    pageUrl: TAB_PAGE_URL,
    readingSessionId: "session-1",
    composerFocus: null,
  });
  deleteDraftMock.mockClear();
  scheduleDraftSaveMock.mockClear();
}

function typeAndSubmit(): void {
  const node = screen.getByLabelText("Nhập câu hỏi") as HTMLTextAreaElement;
  fireEvent.change(node, { target: { value: "câu hỏi probe F04-C7" } });
  expect(useTabContextStore.getState().draft).toBe("câu hỏi probe F04-C7");
  fireEvent.keyDown(node, { key: "Enter", shiftKey: false });
}

beforeEach(() => {
  cleanup();
  resetComposer("");
});

describe("PromptInputBox draft consumption (F04-C7)", () => {
  it("clears composer + persisted draft when the turn starts (onSubmit → true)", async () => {
    render(<PromptInputBox privacyMode={false} onSubmit={() => true} />);
    typeAndSubmit();
    await act(async () => undefined);
    expect(useTabContextStore.getState().draft).toBe("");
    expect(deleteDraftMock).toHaveBeenCalledWith(TAB_PAGE_URL);
  });

  it("keeps composer + persisted draft when the turn is blocked (onSubmit → false)", async () => {
    render(<PromptInputBox privacyMode={false} onSubmit={() => false} />);
    typeAndSubmit();
    await act(async () => undefined);
    expect(useTabContextStore.getState().draft).toBe("câu hỏi probe F04-C7");
    expect(deleteDraftMock).not.toHaveBeenCalled();
  });

  it("keeps the draft while onSubmit is still pending (stream handshake in flight)", async () => {
    let resolve: (v: boolean) => undefined = () => undefined;
    render(
      <PromptInputBox
        privacyMode={false}
        onSubmit={() =>
          new Promise<boolean>((r) => {
            resolve = (v) => (r(v), undefined);
          })
        }
      />,
    );
    typeAndSubmit();
    await act(async () => undefined);
    // still pending → nothing consumed yet
    expect(useTabContextStore.getState().draft).toBe("câu hỏi probe F04-C7");
    expect(deleteDraftMock).not.toHaveBeenCalled();
    // handshake fails → draft survives
    await act(async () => {
      resolve(false);
    });
    expect(useTabContextStore.getState().draft).toBe("câu hỏi probe F04-C7");
    expect(deleteDraftMock).not.toHaveBeenCalled();
  });
});

describe("PromptInputBox IME composition (G2)", () => {
  it("Enter while an IME is composing does NOT send (commits the word only)", () => {
    const onSubmit = vi.fn(() => true);
    render(<PromptInputBox privacyMode={false} onSubmit={onSubmit} />);
    const node = screen.getByLabelText("Nhập câu hỏi") as HTMLTextAreaElement;
    fireEvent.change(node, { target: { value: "xin chà" } });
    fireEvent.keyDown(node, { key: "Enter", isComposing: true });
    fireEvent.keyDown(node, { key: "Enter", keyCode: 229 });
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("a plain Enter after composition still sends", () => {
    const onSubmit = vi.fn(() => true);
    render(<PromptInputBox privacyMode={false} onSubmit={onSubmit} />);
    const node = screen.getByLabelText("Nhập câu hỏi") as HTMLTextAreaElement;
    fireEvent.change(node, { target: { value: "xin chào" } });
    fireEvent.keyDown(node, { key: "Enter" });
    expect(onSubmit).toHaveBeenCalledWith("xin chào", expect.objectContaining({ onStarted: expect.any(Function) }));
  });
});

describe("PromptInputBox while the answer streams (G1)", () => {
  it("clears the sent question at stream START, not when the answer ends", async () => {
    let finish!: (ok: boolean) => void;
    const onSubmit = vi.fn(
      (_prompt: string, hooks: { onStarted: () => void }) =>
        new Promise<boolean>((resolve) => {
          hooks.onStarted(); // `start` event arrives…
          finish = resolve; // …the answer keeps streaming
        }),
    );
    render(<PromptInputBox privacyMode={false} onSubmit={onSubmit} />);
    typeAndSubmit();
    await act(async () => undefined);
    expect(useTabContextStore.getState().draft).toBe("");
    expect(deleteDraftMock).toHaveBeenCalledWith(TAB_PAGE_URL);
    await act(async () => finish(true));
    expect(deleteDraftMock).toHaveBeenCalledTimes(1);
  });

  it("text typed while the answer streams survives the end of the stream", async () => {
    let finish!: (ok: boolean) => void;
    const onSubmit = vi.fn(
      () =>
        new Promise<boolean>((resolve) => {
          finish = resolve; // no start yet — the composer still holds the text
        }),
    );
    render(<PromptInputBox privacyMode={false} onSubmit={onSubmit} />);
    typeAndSubmit();
    const node = screen.getByLabelText("Nhập câu hỏi") as HTMLTextAreaElement;
    fireEvent.change(node, { target: { value: "câu hỏi tiếp theo" } });
    await act(async () => finish(true));
    expect(useTabContextStore.getState().draft).toBe("câu hỏi tiếp theo");
    expect(deleteDraftMock).not.toHaveBeenCalled();
  });

  it("busy → Send is locked (Enter and the button), typing still works", () => {
    const onSubmit = vi.fn(() => true);
    render(<PromptInputBox privacyMode={false} busy onSubmit={onSubmit} />);
    const node = screen.getByLabelText("Nhập câu hỏi") as HTMLTextAreaElement;
    expect(node.disabled).toBe(false);
    fireEvent.change(node, { target: { value: "gõ trước câu sau" } });
    fireEvent.keyDown(node, { key: "Enter" });
    const send = screen.getByRole("button", { name: "Gửi" }) as HTMLButtonElement;
    expect(send.disabled).toBe(true);
    fireEvent.click(send);
    expect(onSubmit).not.toHaveBeenCalled();
    expect(useTabContextStore.getState().draft).toBe("gõ trước câu sau");
  });
});
