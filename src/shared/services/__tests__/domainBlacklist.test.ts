/**
 * Domain blacklist matcher tests (FE-16) — the ONE canonical matcher shared
 * by the content script (per-frame inertness), the background badge and the
 * Side Panel pre-request gate.
 */
import { describe, expect, it } from "vitest";
import {
  hostnameOf,
  isBlacklistedHost,
  isBlacklistedUrl,
} from "@/shared/services/domainBlacklist";

describe("isBlacklistedHost", () => {
  it("matches exact hosts (case-insensitive)", () => {
    expect(isBlacklistedHost("Intranet.Company.Internal", ["intranet.company.internal"])).toBe(true);
    expect(isBlacklistedHost("example.com", ["example.org"])).toBe(false);
  });

  it("strips scheme and path from stored patterns", () => {
    expect(isBlacklistedHost("intranet.co", ["https://intranet.co/settings"])).toBe(true);
  });

  it("supports *. wildcards for subdomains (DNS semantics: bare domain excluded)", () => {
    expect(isBlacklistedHost("a.corp.internal", ["*.corp.internal"])).toBe(true);
    expect(isBlacklistedHost("corp.internal", ["*.corp.internal"])).toBe(false);
    expect(isBlacklistedHost("notcorp.internal", ["*.corp.internal"])).toBe(false);
  });

  it("ignores empty patterns and never matches everything", () => {
    expect(isBlacklistedHost("anything.com", [""])).toBe(false);
  });
});

describe("isBlacklistedUrl / hostnameOf", () => {
  it("extracts the hostname of full URLs", () => {
    expect(hostnameOf("https://mail.corp.internal/inbox?id=1")).toBe("mail.corp.internal");
    expect(hostnameOf("not a url")).toBeNull();
  });

  it("blocks a full URL against the patterns", () => {
    expect(isBlacklistedUrl("https://intranet.company.internal/x", ["intranet.company.internal"])).toBe(true);
    expect(isBlacklistedUrl("https://allowed.example.com/x", ["intranet.company.internal"])).toBe(false);
    expect(isBlacklistedUrl("", ["example.com"])).toBe(false);
  });
});
