import { describe, expect, it } from "vitest";
import { isImeComposing } from "@/shared/utils/keyboard";

describe("isImeComposing (G2)", () => {
  it("detects React synthetic events composing via nativeEvent", () => {
    expect(isImeComposing({ nativeEvent: { isComposing: true } })).toBe(true);
  });

  it("detects native KeyboardEvent.isComposing", () => {
    expect(isImeComposing({ isComposing: true })).toBe(true);
  });

  it("detects the legacy 229 'Process' keyCode", () => {
    expect(isImeComposing({ keyCode: 229 })).toBe(true);
  });

  it("is false for a plain Enter", () => {
    expect(isImeComposing({ nativeEvent: { isComposing: false }, keyCode: 13 })).toBe(false);
    expect(isImeComposing({})).toBe(false);
  });
});
