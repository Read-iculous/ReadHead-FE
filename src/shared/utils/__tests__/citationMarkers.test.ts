import { describe, expect, it } from "vitest";
import { stripCitationMarkers } from "../citationMarkers";

describe("stripCitationMarkers", () => {
  it("removes complete [p-N] markers from the text", () => {
    expect(stripCitationMarkers("[p-1] Danh sách chặn tên miền")).toBe(
      " Danh sách chặn tên miền",
    );
    expect(stripCitationMarkers("Trang dùng cookies [p-2] và trackers [p-3].")).toBe(
      "Trang dùng cookies  và trackers .",
    );
  });

  it("keeps ordinary bracketed text intact", () => {
    expect(stripCitationMarkers("xem [nguồn] tại đây")).toBe("xem [nguồn] tại đây");
    expect(stripCitationMarkers("array[0] và [b]bold[/b]")).toBe(
      "array[0] và [b]bold[/b]",
    );
  });

  it("hides a trailing partial marker while streaming", () => {
    for (const partial of ["text [", "text [p", "text [p-", "text [p-12"]) {
      expect(stripCitationMarkers(partial, true)).toBe("text ");
    }
  });

  it("keeps the full text when not streaming even with a partial-looking tail", () => {
    expect(stripCitationMarkers("markdown link [label")).toBe("markdown link [label");
  });

  it("does not modify text without markers", () => {
    expect(stripCitationMarkers("Không có trích dẫn.", true)).toBe(
      "Không có trích dẫn.",
    );
  });
});
