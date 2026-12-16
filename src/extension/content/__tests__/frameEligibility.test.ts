/**
 * K5 — tiny subframes (ads, widgets, pixels) never boot the in-page stack;
 * the top frame always does; a subframe that grows boots at that moment.
 */
import { describe, expect, it, vi } from "vitest";
import {
  MIN_FRAME_HEIGHT,
  MIN_FRAME_WIDTH,
  isFrameEligible,
  whenFrameEligible,
} from "@/extension/content/frameEligibility";

function fakeFrame(width: number, height: number, top = false) {
  const target = new EventTarget();
  const win = {
    innerWidth: width,
    innerHeight: height,
    addEventListener: target.addEventListener.bind(target),
    removeEventListener: target.removeEventListener.bind(target),
    dispatchEvent: target.dispatchEvent.bind(target),
  } as unknown as Window & { innerWidth: number; innerHeight: number };
  (win as unknown as { self: unknown; top: unknown }).self = win;
  (win as unknown as { top: unknown }).top = top ? win : {};
  return win;
}

describe("frame eligibility (K5)", () => {
  it("the top frame always qualifies, whatever its size", () => {
    expect(isFrameEligible(fakeFrame(10, 10, true))).toBe(true);
  });

  it("a tiny subframe (ad slot / pixel) does not qualify; a readable one does", () => {
    expect(isFrameEligible(fakeFrame(300, 250))).toBe(false);
    expect(isFrameEligible(fakeFrame(1, 1))).toBe(false);
    expect(isFrameEligible(fakeFrame(MIN_FRAME_WIDTH, MIN_FRAME_HEIGHT))).toBe(true);
  });

  it("an eligible frame boots immediately", () => {
    const boot = vi.fn();
    whenFrameEligible(boot, fakeFrame(800, 600));
    expect(boot).toHaveBeenCalledTimes(1);
  });

  it("a small frame boots once it grows past the threshold — and only once", () => {
    const boot = vi.fn();
    const frame = fakeFrame(200, 100);
    whenFrameEligible(boot, frame);
    expect(boot).not.toHaveBeenCalled();

    frame.dispatchEvent(new Event("resize"));
    expect(boot).not.toHaveBeenCalled();

    frame.innerWidth = 900;
    frame.innerHeight = 700;
    frame.dispatchEvent(new Event("resize"));
    frame.dispatchEvent(new Event("resize"));
    expect(boot).toHaveBeenCalledTimes(1);
  });

  it("the disposer cancels a pending wait", () => {
    const boot = vi.fn();
    const frame = fakeFrame(200, 100);
    const dispose = whenFrameEligible(boot, frame);
    dispose();
    frame.innerWidth = 900;
    frame.innerHeight = 700;
    frame.dispatchEvent(new Event("resize"));
    expect(boot).not.toHaveBeenCalled();
  });
});
