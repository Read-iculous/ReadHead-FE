/**
 * Background domain gate tests (FE-16) — the pure tab-privacy decision
 * (badge ⊘ graying input). Chrome APIs are not exercised here (jsdom).
 */
import { describe, expect, it } from "vitest";
import { isTabPrivacyBlocked } from "@/extension/background/domainGate";

describe("isTabPrivacyBlocked", () => {
  it("blocks http(s) URLs on the blacklist", () => {
    expect(
      isTabPrivacyBlocked("https://intranet.company.internal/home", ["intranet.company.internal"]),
    ).toBe(true);
    expect(
      isTabPrivacyBlocked("https://example.com", ["intranet.company.internal"]),
    ).toBe(false);
  });

  it("never blocks chrome:// or unknown-URL tabs", () => {
    expect(isTabPrivacyBlocked("chrome://extensions", ["extensions"])).toBe(false);
    expect(isTabPrivacyBlocked(null, ["example.com"])).toBe(false);
    expect(isTabPrivacyBlocked(undefined, [])).toBe(false);
  });
});
