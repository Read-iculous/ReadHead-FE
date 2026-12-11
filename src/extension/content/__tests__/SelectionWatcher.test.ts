import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  extractSelection,
  isInEditableField,
  SELECTION_BYTE_CAP,
  SelectionWatcher,
  shouldSuppressDoubleClick,
} from "@/extension/content/SelectionWatcher";

/** Select `text` inside the container using a Range (jsdom-safe). */
function selectText(container: HTMLElement, text: string): Selection {
  const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT);
  let node = walker.nextNode() as Text | null;
  while (node) {
    const index = (node.textContent ?? "").indexOf(text);
    if (index >= 0) {
      const range = document.createRange();
      range.setStart(node, index);
      range.setEnd(node, index + text.length);
      const selection = document.getSelection();
      selection?.removeAllRanges();
      selection?.addRange(range);
      return selection!;
    }
    node = walker.nextNode() as Text | null;
  }
  throw new Error(`text not found: ${text}`);
}

function clearSelection(): void {
  document.getSelection()?.removeAllRanges();
}

/** Non-null reports only — null reports are the menu-dismissal signal. */
function realReports(callback: ReturnType<typeof vi.fn>): Array<{ text: string }> {
  return callback.mock.calls
    .map((call: unknown[]) => call[0] as { text: string } | null)
    .filter((info) => info !== null);
}

beforeEach(() => {
  document.body.innerHTML = "";
  clearSelection();
});

// jsdom implements Range selection but not Range.getBoundingClientRect.
beforeAll(() => {
  if (!Range.prototype.getBoundingClientRect) {
    Range.prototype.getBoundingClientRect = function (): DOMRect {
      return {
        top: 10,
        bottom: 30,
        left: 10,
        right: 110,
        width: 100,
        height: 20,
        x: 10,
        y: 10,
        toJSON: () => undefined,
      } as DOMRect;
    };
  }
});

afterEach(() => {
  document.body.innerHTML = "";
  clearSelection();
});

describe("SelectionWatcher — selection detection (FE-07)", () => {
  it("reports a usable selection with its text", () => {
    const p = document.createElement("p");
    p.textContent = "Đoạn văn tiếng Việt để chọn thử nghiệm";
    document.body.appendChild(p);

    const callback = vi.fn();
    const watcher = new SelectionWatcher(callback);
    selectText(p, "Đoạn văn tiếng Việt");
    document.dispatchEvent(new Event("selectionchange"));

    expect(callback).toHaveBeenCalledTimes(1);
    const info = callback.mock.calls[0][0];
    expect(info.text).toBe("Đoạn văn tiếng Việt");
    expect(info.truncated).toBe(false);
    watcher.dispose();
  });

  it("filters micro-selections (< 3 chars) and whitespace-only selections", () => {
    const p = document.createElement("p");
    p.textContent = "ab   cd từ ngắn";
    document.body.appendChild(p);
    const callback = vi.fn();
    const watcher = new SelectionWatcher(callback);

    selectText(p, "ab");
    document.dispatchEvent(new Event("selectionchange"));
    expect(realReports(callback)).toHaveLength(0);

    // Pure whitespace between words (>= 3 chars of spaces) is still filtered.
    selectText(p, "   ");
    document.dispatchEvent(new Event("selectionchange"));
    expect(realReports(callback)).toHaveLength(0);
    watcher.dispose();
  });

  it("never triggers inside editable fields the user is composing in", () => {
    const input = document.createElement("input");
    input.value = "typing in progress here";
    document.body.appendChild(input);

    const callback = vi.fn();
    const watcher = new SelectionWatcher(callback);

    const range = document.createRange();
    range.selectNodeContents(input);
    const selection = document.getSelection();
    selection?.removeAllRanges();
    selection?.addRange(range);
    document.dispatchEvent(new Event("selectionchange"));

    expect(realReports(callback)).toHaveLength(0);
    watcher.dispose();
  });

  it("skips contenteditable roots (isInEditableField walks up the tree)", () => {
    const editor = document.createElement("div");
    editor.setAttribute("contenteditable", "true");
    const span = document.createElement("span");
    editor.appendChild(span);
    document.body.appendChild(editor);

    expect(isInEditableField(span)).toBe(true);
    expect(isInEditableField(editor.firstChild)).toBe(true);
    expect(isInEditableField(document.body)).toBe(false);
  });

  it("suppresses double-click single-word selections (bubble suppressed)", () => {
    const p = document.createElement("p");
    p.textContent = "vocabulary paragraph with many words for selection";
    document.body.appendChild(p);

    const callback = vi.fn();
    const watcher = new SelectionWatcher(callback);

    // Simulate a double-click: mouseup with detail=2, then select one word.
    p.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, detail: 2 }));
    selectText(p, "vocabulary");
    document.dispatchEvent(new Event("selectionchange"));
    expect(realReports(callback)).toHaveLength(0);

    // A single click (detail=1) on the same word is fine.
    p.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, detail: 1 }));
    document.dispatchEvent(new Event("selectionchange"));
    expect(realReports(callback)).toHaveLength(1);
    expect(realReports(callback)[0].text).toBe("vocabulary");
    watcher.dispose();
  });

  it("shouldSuppressDoubleClick allows multi-word double-click and hotkey path", () => {
    expect(shouldSuppressDoubleClick(2, "word")).toBe(true);
    expect(shouldSuppressDoubleClick(3, "word")).toBe(true);
    expect(shouldSuppressDoubleClick(2, "two words")).toBe(false);
    expect(shouldSuppressDoubleClick(1, "word")).toBe(false);
  });

  it("truncates selections beyond the 10,000-byte cap with a flag", () => {
    const longText = "Tiếng Việt 😀 ".repeat(1200); // ~16KB of UTF-8
    const p = document.createElement("p");
    p.textContent = longText;
    document.body.appendChild(p);

    const info = (() => {
      selectText(p, longText);
      return extractSelection();
    })();

    expect(info).not.toBeNull();
    expect(info!.truncated).toBe(true);
    expect(new TextEncoder().encode(info!.text).length).toBeLessThanOrEqual(SELECTION_BYTE_CAP);
    // Truncation never splits a multi-byte character.
    expect(info!.text.includes("\uFFFD")).toBe(false);
  });

  it("extractSelection ignores collapsed selections", () => {
    const p = document.createElement("p");
    p.textContent = "collapsed selection test content";
    document.body.appendChild(p);
    expect(extractSelection()).toBeNull();
  });

  it("re-reports when the selection text changes, not on every event", () => {
    const p = document.createElement("p");
    p.textContent = "first part of the text and second part";
    document.body.appendChild(p);
    const callback = vi.fn();
    const watcher = new SelectionWatcher(callback);

    selectText(p, "first part");
    document.dispatchEvent(new Event("selectionchange"));
    document.dispatchEvent(new Event("selectionchange")); // same text — deduped
    expect(callback).toHaveBeenCalledTimes(1);

    selectText(p, "second part");
    document.dispatchEvent(new Event("selectionchange"));
    expect(callback).toHaveBeenCalledTimes(2);
    watcher.dispose();
  });

  it("mid-drag selectionchange never reports; mouseup does (bug #7: focus-steal killed drag-select)", () => {
    const p = document.createElement("p");
    p.textContent = "drag select a long passage of text";
    document.body.appendChild(p);
    const callback = vi.fn();
    const watcher = new SelectionWatcher(callback);

    // A drag: mousedown, growing selection, selectionchange storm mid-drag.
    p.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
    selectText(p, "drag select a long");
    document.dispatchEvent(new Event("selectionchange"));
    document.dispatchEvent(new Event("selectionchange"));
    expect(callback).not.toHaveBeenCalled(); // menu must NOT mount mid-drag

    // mouseup ends the gesture — exactly one report, with the final text.
    p.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, detail: 1 }));
    expect(callback).toHaveBeenCalledTimes(1);
    expect(callback.mock.calls[0][0].text).toBe("drag select a long");
    watcher.dispose();
  });

  it("re-reports the SAME text when a new gesture starts outside the overlay (bug #13)", () => {
    const p = document.createElement("p");
    p.textContent = "select the very same passage twice in a row";
    document.body.appendChild(p);
    const callback = vi.fn();
    const watcher = new SelectionWatcher(callback);

    // First gesture: drag → mouseup → menu shows.
    p.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
    selectText(p, "the very same passage");
    p.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, detail: 1 }));
    expect(callback).toHaveBeenCalledTimes(1);

    // The user acts on it (menu dismissed) but the page selection survives.
    // A second identical drag MUST re-report instead of being deduped away.
    p.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
    p.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, detail: 1 }));
    document.dispatchEvent(new Event("selectionchange"));
    expect(callback).toHaveBeenCalledTimes(2);
    watcher.dispose();
  });

  it("mousedown inside the overlay host does NOT re-arm the dedupe guard (bug #13 edge)", () => {
    const p = document.createElement("p");
    p.textContent = "page selection stays alive while the toast is used";
    document.body.appendChild(p);
    const callback = vi.fn();
    const watcher = new SelectionWatcher(callback);

    p.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
    selectText(p, "page selection stays alive");
    p.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, detail: 1 }));
    expect(callback).toHaveBeenCalledTimes(1);

    // Click on the overlay host (chip / toast button) — retargeted to the
    // host at the shadow boundary. The menu must NOT re-mount on mouseup.
    const host = document.createElement("readhead-overlay-root");
    document.body.appendChild(host);
    host.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
    host.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, detail: 1 }));
    document.dispatchEvent(new Event("selectionchange"));
    expect(callback).toHaveBeenCalledTimes(1);
    watcher.dispose();
  });

  it("collapsing the selection reports null so the menu tears down (bug #13c)", () => {
    const p = document.createElement("p");
    p.textContent = "collapse this selection with a plain click";
    document.body.appendChild(p);
    const callback = vi.fn();
    const watcher = new SelectionWatcher(callback);

    selectText(p, "collapse this selection");
    document.dispatchEvent(new Event("selectionchange"));
    expect(callback).toHaveBeenCalledTimes(1);

    // A plain click collapses the selection — the watcher must notify the
    // host (null report) so the stale menu unmounts.
    clearSelection();
    document.dispatchEvent(new Event("selectionchange"));
    expect(callback).toHaveBeenCalledTimes(2);
    expect(callback.mock.calls[1][0]).toBeNull();
    watcher.dispose();
  });

  it("blur (drag ends outside the window) resets the drag gate", () => {
    const p = document.createElement("p");
    p.textContent = "selection after a stray blur still reports";
    document.body.appendChild(p);
    const callback = vi.fn();
    const watcher = new SelectionWatcher(callback);

    p.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
    window.dispatchEvent(new Event("blur")); // drag left the window
    selectText(p, "selection after");
    document.dispatchEvent(new Event("selectionchange"));
    expect(callback).toHaveBeenCalledTimes(1);
    watcher.dispose();
  });

  it("dispose removes all listeners (no zombie handlers)", () => {
    const spy = vi.spyOn(document, "removeEventListener");
    const watcher = new SelectionWatcher(vi.fn());
    watcher.dispose();
    expect(spy).toHaveBeenCalledWith("selectionchange", expect.any(Function), true);
    expect(spy).toHaveBeenCalledWith("mouseup", expect.any(Function), true);
    expect(spy).toHaveBeenCalledWith("keyup", expect.any(Function), true);
    spy.mockRestore();
  });
});
