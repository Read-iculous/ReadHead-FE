/**
 * F11-C9 — pageIdentity: the shared "fragment is not page identity" rule
 * (owner decision 2026-12-14). Every consumer that keys persistent state by
 * page URL must route through `pageIdentityKey`.
 */
import { describe, expect, it } from "vitest";
import { pageIdentityKey } from "@/shared/services/pageIdentity";

describe("pageIdentityKey", () => {
  it("strips the fragment", () => {
    expect(pageIdentityKey("https://example.com/article#section")).toBe(
      "https://example.com/article",
    );
  });

  it("keeps the query string (BE exact-match semantics)", () => {
    expect(pageIdentityKey("https://example.com/search?q=x&utm=y")).toBe(
      "https://example.com/search?q=x&utm=y",
    );
    expect(pageIdentityKey("https://example.com/a?utm=x#top")).toBe(
      "https://example.com/a?utm=x",
    );
  });

  it("leaves fragment-free URLs untouched", () => {
    expect(pageIdentityKey("https://example.com/")).toBe("https://example.com/");
  });

  it("only strips the FIRST fragment marker", () => {
    expect(pageIdentityKey("https://example.com/a#b#c")).toBe("https://example.com/a");
  });

  it("is lenient on opaque/empty URLs (no URL constructor throws)", () => {
    expect(pageIdentityKey("chrome-extension://abc/index.html#panel")).toBe(
      "chrome-extension://abc/index.html",
    );
    expect(pageIdentityKey("")).toBe("");
  });
});
