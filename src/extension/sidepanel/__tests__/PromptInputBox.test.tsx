/**
 * PromptInputBox tests (F04-C7 — validation 14/12): the composer consumes
 * the draft ONLY when `onSubmit` resolves true (the turn really started).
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
    expect(onSubmit).toHaveBeenCalledWith("xin chào");
  });
});
