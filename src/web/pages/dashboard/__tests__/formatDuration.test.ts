/**
 * formatDuration (F06-C4) — reading-time card boundary contract: "Xh Ym"
 * formatting across 0s / 59s / exactly 3600s ("1h 0m") / >86400s.
 */
import { describe, expect, it } from "vitest";
import { formatDuration } from "@/web/pages/dashboard/OverviewPage";

describe("formatDuration", () => {
  it("formats the checklist boundary values", () => {
    expect(formatDuration(0)).toBe("0m");
    expect(formatDuration(59)).toBe("1m"); // rounds to the nearest minute
    expect(formatDuration(3600)).toBe("1h 0m");
    expect(formatDuration(16320)).toBe("4h 32m"); // spec example
    expect(formatDuration(90000)).toBe("25h 0m"); // >1 day keeps counting
  });

  it("carries a rounded 60m into the next hour instead of printing 60m", () => {
    expect(formatDuration(3599)).toBe("1h 0m");
  });

  it("never prints negative values", () => {
    expect(formatDuration(-5)).toBe("0m");
  });
});
