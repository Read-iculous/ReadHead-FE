import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import {
  computeBubblePosition,
  FloatingMenu,
  mountFloatingMenu,
} from "@/extension/content/FloatingActionMenu";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

const rect = (over: Partial<DOMRect> = {}): DOMRect =>
  ({
    top: 200,
    bottom: 220,
    left: 100,
    right: 300,
    width: 200,
    height: 20,
    x: 100,
    y: 200,
    toJSON: () => undefined,
    ...over,
  }) as DOMRect;

beforeEach(() => {
  document.body.innerHTML = "";
});

afterEach(() => {
  cleanup();
  document.body.innerHTML = "";
});

describe("computeBubblePosition (FE-07)", () => {
  const viewport = { width: 1280, height: 800 };
  const bubble = { width: 360, height: 44 };

  it("places the bubble 8px above the selection by default", () => {
    const position = computeBubblePosition(rect(), bubble, viewport);
    expect(position.placement).toBe("above");
    expect(position.top).toBe(200 - 44 - 8);
  });

  it("flips below when there is no room above (screen-edge collision)", () => {
    const nearTop = rect({ top: 20, bottom: 40 });
    const position = computeBubblePosition(nearTop, bubble, viewport);
    expect(position.placement).toBe("below");
    expect(position.top).toBe(40 + 8);
  });

  it("clamps horizontally inside the viewport", () => {
    const farRight = rect({ left: 1200, right: 1280 });
    const position = computeBubblePosition(farRight, bubble, viewport);
    expect(position.left).toBe(1280 - 360 - 8);
    expect(position.left).toBeGreaterThanOrEqual(8);
  });
});

describe("FloatingMenu — chips, keyboard & truncation chip", () => {
  const baseProps = {
    selection: { text: "đoạn được chọn", truncated: false, rect: rect() },
    onAction: vi.fn(),
    onHighlight: vi.fn(),
    onDismiss: vi.fn(),
  };

  it("renders 5 chips and dispatches READHEAD_ACTION actions", () => {
    const onAction = vi.fn();
    render(<FloatingMenu {...baseProps} onAction={onAction} />);

    for (const label of ["Giải thích", "Tóm tắt", "Dịch", "Hỏi AI", "Highlight"]) {
      expect(screen.getByRole("button", { name: label })).toBeTruthy();
    }

    fireEvent.click(screen.getByRole("button", { name: "Giải thích" }));
    expect(onAction).toHaveBeenCalledWith("explain", "đoạn được chọn");

    fireEvent.click(screen.getByRole("button", { name: "Tóm tắt" }));
    expect(onAction).toHaveBeenCalledWith("summarize", "đoạn được chọn");
    expect(baseProps.onHighlight).not.toHaveBeenCalled();
  });

  it("shows the truncation warning chip only when truncated", () => {
    const { rerender } = render(<FloatingMenu {...baseProps} />);
    expect(screen.queryByRole("status")).toBeNull();

    rerender(
      <FloatingMenu
        {...baseProps}
        selection={{ text: "x".repeat(10), truncated: true, rect: rect() }}
      />,
    );
    expect(screen.getByRole("status").textContent).toContain("10 KB");
  });

  it("traps Tab focus within the bubble (WCAG keyboard AC)", () => {
    render(<FloatingMenu {...baseProps} />);
    const buttons = Array.from(document.querySelectorAll("button"));
    buttons[0].focus();

    // Tab from the last chip wraps to the first (trap, never escapes).
    const last = buttons[buttons.length - 1];
    last.focus();
    fireEvent.keyDown(last, { key: "Tab" });
    expect(document.activeElement).toBe(buttons[0]);

    // Shift+Tab from the first wraps back to the last.
    fireEvent.keyDown(buttons[0], { key: "Tab", shiftKey: true });
    expect(document.activeElement).toBe(last);
  });

  it("Escape dismisses the bubble", () => {
    const onDismiss = vi.fn();
    render(<FloatingMenu {...baseProps} onDismiss={onDismiss} />);
    fireEvent.keyDown(screen.getByRole("toolbar"), { key: "Escape" });
    expect(onDismiss).toHaveBeenCalled();
  });

  it("FE-36: Quiz chip DISABLED + hint khi selection < 20 từ", () => {
    const onAction = vi.fn();
    render(<FloatingMenu {...baseProps} onAction={onAction} />);
    const chip = screen.getByRole("button", { name: "Quiz" }) as HTMLButtonElement;
    expect(chip.disabled).toBe(true);
    expect(chip.getAttribute("aria-disabled")).toBe("true");
    expect(chip.title).toContain("20");
    fireEvent.click(chip);
    expect(onAction).not.toHaveBeenCalled();
  });

  it("FE-36: Quiz chip ENABLED khi selection ≥ 20 từ → dispatch 'quiz'", () => {
    const onAction = vi.fn();
    render(
      <FloatingMenu
        {...baseProps}
        selection={{ text: "từ ".repeat(25), truncated: false, rect: rect() }}
        onAction={onAction}
      />,
    );
    const chip = screen.getByRole("button", { name: "Quiz" }) as HTMLButtonElement;
    expect(chip.disabled).toBe(false);
    fireEvent.click(chip);
    expect(onAction).toHaveBeenCalledWith("quiz", "từ ".repeat(25));
  });
});

describe("mountFloatingMenu — closed shadow root controller", () => {
  it("mounts into the provided shadow root; closed root stays inaccessible", () => {
    const host = document.createElement("readhead-overlay-root");
    document.body.appendChild(host);
    const shadow = host.attachShadow({ mode: "open" }); // test-only open mode
    const onAction = vi.fn();
    const onDismiss = vi.fn();

    const controller = mountFloatingMenu({
      shadow,
      onAction,
      onHighlight: vi.fn(),
      onDismiss,
    });
    expect(controller.isVisible()).toBe(false);

    act(() => controller.show({ text: "chọn thử", truncated: false, rect: rect() }));
    expect(controller.isVisible()).toBe(true);
    const toolbar = shadow.querySelector('[role="toolbar"]');
    expect(toolbar).not.toBeNull();

    // Chip click → onAction + auto-dismiss via controller callback wiring.
    const explain = shadow.querySelector<HTMLButtonElement>("button");
    explain?.click();
    expect(onAction).toHaveBeenCalled();

    act(() => controller.dismiss());
    expect(controller.isVisible()).toBe(false);
    expect(onDismiss).toHaveBeenCalled();
  });

  it("a closed shadow root hides the DOM from host scripts", () => {
    const host = document.createElement("readhead-overlay-root");
    document.body.appendChild(host);
    const shadow = host.attachShadow({ mode: "closed" });
    const controller = mountFloatingMenu({
      shadow,
      onAction: vi.fn(),
      onHighlight: vi.fn(),
      onDismiss: vi.fn(),
    });
    act(() => controller.show({ text: "abc def ghi", truncated: false, rect: rect() }));

    expect(host.shadowRoot).toBeNull(); // host-page JS sees nothing
    expect(shadow.querySelector('[role="toolbar"]')).not.toBeNull(); // we can
  });
});
