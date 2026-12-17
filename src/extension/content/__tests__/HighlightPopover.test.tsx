/**
 * HighlightPopover — note auto-save behavior (bug F-NOTE-1 fix, 2026-12-13).
 * The popover can close WITHOUT a blur ever firing (Escape unmounts the
 * focused textarea — Chrome fires no focusout for removed elements), so the
 * note must save debounced while typing AND flush on unmount.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { HighlightPopover } from "@/extension/content/HighlightPopover";
import type { HighlightItem } from "@/shared/types/highlights";
import { cleanup, fireEvent, render } from "@testing-library/react";

const makeItem = (over: Partial<HighlightItem> = {}): HighlightItem => ({
  id: "00000000-0000-0000-0000-000000000001",
  page_url: "https://example.com/",
  highlighted_text: "đoạn được đánh dấu",
  user_note: null,
  color: "yellow",
  version: 1,
  is_deleted: false,
  created_at: "2026-12-13T00:00:00Z",
  updated_at: "2026-12-13T00:00:00Z",
  ...over,
});

const rect = {
  top: 100,
  bottom: 120,
  left: 10,
  right: 200,
  width: 190,
  height: 20,
  x: 10,
  y: 100,
  toJSON: () => undefined,
} as DOMRect;

const baseProps = (over: Partial<HighlightItem> = {}) => ({
  item: makeItem(over),
  remaining: 100,
  privacyMode: false,
  missing: false,
  anchorRect: rect,
  onColorChange: vi.fn(),
  onNoteSave: vi.fn(),
  onDelete: vi.fn(),
  onDismiss: vi.fn(),
});

beforeEach(() => {
  vi.useFakeTimers();
  document.body.innerHTML = "";
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  document.body.innerHTML = "";
});

describe("HighlightPopover — note auto-save (F-NOTE-1 fix)", () => {
  it("saves debounced ~700ms after the last keystroke", () => {
    const onNoteSave = vi.fn();
    const props = baseProps();
    props.onNoteSave = onNoteSave;
    const { container } = render(<HighlightPopover {...props} />);
    const textarea = container.querySelector("textarea") as HTMLTextAreaElement;

    fireEvent.change(textarea, { target: { value: "ghi chú A" } });
    expect(onNoteSave).not.toHaveBeenCalled(); // chưa tới hạn debounce

    act(() => {
      vi.advanceTimersByTime(700);
    });
    expect(onNoteSave).toHaveBeenCalledTimes(1);
    expect(onNoteSave).toHaveBeenCalledWith("ghi chú A");
  });

  it("debounces bursts — one save for continuous typing", () => {
    const onNoteSave = vi.fn();
    const props = baseProps();
    props.onNoteSave = onNoteSave;
    const { container } = render(<HighlightPopover {...props} />);
    const textarea = container.querySelector("textarea") as HTMLTextAreaElement;

    fireEvent.change(textarea, { target: { value: "g" } });
    act(() => {
      vi.advanceTimersByTime(300);
    });
    fireEvent.change(textarea, { target: { value: "ghi" } });
    act(() => {
      vi.advanceTimersByTime(300);
    });
    fireEvent.change(textarea, { target: { value: "ghi chú" } });
    expect(onNoteSave).not.toHaveBeenCalled();

    act(() => {
      vi.advanceTimersByTime(700);
    });
    expect(onNoteSave).toHaveBeenCalledTimes(1);
    expect(onNoteSave).toHaveBeenCalledWith("ghi chú");
  });

  it("flushes the typed note on UNMOUNT even without any blur (Escape path)", () => {
    const onNoteSave = vi.fn();
    const props = baseProps();
    props.onNoteSave = onNoteSave;
    const { container, unmount } = render(<HighlightPopover {...props} />);
    const textarea = container.querySelector("textarea") as HTMLTextAreaElement;
    fireEvent.change(textarea, { target: { value: "Note B — Escape phải giữ" } });

    // Popover unmounts (hide()) — no blur event fires in a real browser here.
    unmount();
    expect(onNoteSave).toHaveBeenCalledTimes(1);
    expect(onNoteSave).toHaveBeenCalledWith("Note B — Escape phải giữ");
  });

  it("flush prefers the LATEST value typed before unmount", () => {
    const onNoteSave = vi.fn();
    const props = baseProps();
    props.onNoteSave = onNoteSave;
    const { container, unmount } = render(<HighlightPopover {...props} />);
    const textarea = container.querySelector("textarea") as HTMLTextAreaElement;
    fireEvent.change(textarea, { target: { value: "bản đầu" } });
    fireEvent.change(textarea, { target: { value: "bản cuối" } });
    unmount();
    expect(onNoteSave).toHaveBeenCalledTimes(1);
    expect(onNoteSave).toHaveBeenCalledWith("bản cuối");
  });

  it("does not re-save an unchanged note on blur after the debounce saved it", () => {
    const onNoteSave = vi.fn();
    const props = baseProps();
    props.onNoteSave = onNoteSave;
    const { container } = render(<HighlightPopover {...props} />);
    const textarea = container.querySelector("textarea") as HTMLTextAreaElement;

    fireEvent.change(textarea, { target: { value: "ghi chú A" } });
    act(() => {
      vi.advanceTimersByTime(700);
    });
    expect(onNoteSave).toHaveBeenCalledTimes(1);

    fireEvent.blur(textarea); // giá trị đã lưu — phải là no-op
    expect(onNoteSave).toHaveBeenCalledTimes(1);
  });

  it("still saves immediately on blur (real click-outside path)", () => {
    const onNoteSave = vi.fn();
    const props = baseProps();
    props.onNoteSave = onNoteSave;
    const { container } = render(<HighlightPopover {...props} />);
    const textarea = container.querySelector("textarea") as HTMLTextAreaElement;

    fireEvent.change(textarea, { target: { value: "ghi chú blur" } });
    fireEvent.blur(textarea);
    expect(onNoteSave).toHaveBeenCalledTimes(1);
    expect(onNoteSave).toHaveBeenCalledWith("ghi chú blur");

    act(() => {
      vi.advanceTimersByTime(2000); // debounce đã bị huỷ bởi saveNow
    });
    expect(onNoteSave).toHaveBeenCalledTimes(1);
  });

  it("does not fire a spurious save on mount/unmount without typing (StrictMode safe)", () => {
    const onNoteSave = vi.fn();
    const props = baseProps();
    props.onNoteSave = onNoteSave;
    const { unmount } = render(<HighlightPopover {...props} />);
    unmount();
    expect(onNoteSave).not.toHaveBeenCalled();
  });

  it("clears the debounce timer when typing back to the saved value", () => {
    const onNoteSave = vi.fn();
    const props = baseProps({ user_note: "đã lưu" });
    props.onNoteSave = onNoteSave;
    const { container } = render(<HighlightPopover {...props} />);
    const textarea = container.querySelector("textarea") as HTMLTextAreaElement;

    fireEvent.change(textarea, { target: { value: "đã lưu khác" } });
    fireEvent.change(textarea, { target: { value: "đã lưu" } }); // về đúng giá trị đã lưu
    act(() => {
      vi.advanceTimersByTime(2000);
    });
    fireEvent.blur(textarea);
    expect(onNoteSave).not.toHaveBeenCalled();
  });
});

describe("HighlightPopover — Escape dismiss & focus restore (unchanged behavior)", () => {
  it("Escape calls onDismiss and restores focus to the previously focused element", () => {
    const onDismiss = vi.fn();
    const props = baseProps();
    props.onDismiss = onDismiss;
    const trigger = document.createElement("button");
    trigger.textContent = "mở popover";
    document.body.appendChild(trigger);
    trigger.focus();

    const { container } = render(<HighlightPopover {...props} />);
    const dialog = container.querySelector('[role="dialog"]') as HTMLElement;
    fireEvent.keyDown(dialog, { key: "Escape" });

    expect(onDismiss).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(trigger);
  });

  it("Escape works even when the focus has moved OUTSIDE the popover (outside-click path)", () => {
    const onDismiss = vi.fn();
    const props = baseProps();
    props.onDismiss = onDismiss;
    const { container } = render(<HighlightPopover {...props} />);
    const dialog = container.querySelector('[role="dialog"]') as HTMLElement;
    // Real flow: the user clicks the page body — focus lands there, and the
    // old div-level keydown handler never fired again (dead Escape).
    (document.body as HTMLElement).focus();
    expect(document.activeElement).not.toBe(dialog.querySelector("textarea"));
    fireEvent.keyDown(document.body, { key: "Escape" });

    expect(onDismiss).toHaveBeenCalledTimes(1);
    // Exactly once — the div-level duplicate handler is gone.
    fireEvent.keyDown(dialog, { key: "Escape" });
    expect(onDismiss).toHaveBeenCalledTimes(2);
  });
});

describe("HighlightPopover — delete flushes a pending note first (version race)", () => {
  it("Xóa awaits the pending note save BEFORE calling onDelete", async () => {
    let resolveSave: (() => void) | undefined;
    const onNoteSave = vi.fn(
      () => new Promise<void>((resolve) => { resolveSave = resolve; }),
    );
    const onDelete = vi.fn();
    const props = baseProps();
    props.onNoteSave = onNoteSave;
    props.onDelete = onDelete;
    const { container } = render(<HighlightPopover {...props} />);
    const textarea = container.querySelector("textarea") as HTMLTextAreaElement;

    // Typed but NOT yet saved (inside the 700ms debounce window).
    fireEvent.change(textarea, { target: { value: "ghi chú chưa lưu" } });
    fireEvent.click(container.querySelector("[data-rh-highlight-delete]") as HTMLElement);
    await act(async () => {
      await Promise.resolve();
    });
    // The save was dispatched first; delete waits for it to settle.
    expect(onNoteSave).toHaveBeenCalledTimes(1);
    expect(onNoteSave).toHaveBeenCalledWith("ghi chú chưa lưu");
    expect(onDelete).not.toHaveBeenCalled();

    await act(async () => {
      resolveSave?.();
      await Promise.resolve();
    });
    expect(onDelete).toHaveBeenCalledTimes(1);
  });

  it("Xóa with an unchanged note calls onDelete immediately", async () => {
    const onNoteSave = vi.fn();
    const onDelete = vi.fn();
    const props = baseProps();
    props.onNoteSave = onNoteSave;
    props.onDelete = onDelete;
    const { container } = render(<HighlightPopover {...props} />);
    fireEvent.click(container.querySelector("[data-rh-highlight-delete]") as HTMLElement);
    await act(async () => {
      await Promise.resolve();
    });
    expect(onNoteSave).not.toHaveBeenCalled();
    expect(onDelete).toHaveBeenCalledTimes(1);
  });
});
