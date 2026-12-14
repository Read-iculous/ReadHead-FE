import { describe, expect, it } from "vitest";
import { limitUtf8Bytes, utf8ByteLength } from "@/shared/utils/utf8";

describe("utf8 byte helpers (FE-03)", () => {
  it("measures UTF-8 bytes, not UTF-16 code units", () => {
    // "ê" is 1 UTF-16 unit but 2 UTF-8 bytes; emoji are 2 units / 4 bytes.
    expect(utf8ByteLength("ê")).toBe(2);
    expect(utf8ByteLength("😀")).toBe(4);
    expect(utf8ByteLength("abc")).toBe(3);
    expect(utf8ByteLength("")).toBe(0);
  });

  it("does not split multi-byte characters when truncating", () => {
    const text = "a😀b";
    // 1 + 4 + 1 = 6 bytes; cutting at 3 must drop the whole emoji.
    expect(limitUtf8Bytes(text, 3)).toBe("a");
    expect(limitUtf8Bytes(text, 6)).toBe(text);
    expect(limitUtf8Bytes(text, 100)).toBe(text);
  });

  it("respects the byte budget exactly after truncation", () => {
    const text = "Tiếng Việt😀".repeat(50);
    const result = limitUtf8Bytes(text, 40);
    expect(utf8ByteLength(result)).toBeLessThanOrEqual(40);
  });
});
