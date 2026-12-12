/**
 * driftDismiss (F04-C5) — dismissal memory scoped to the warned extension
 * version, stored in sessionStorage so it survives reloads of the tab but not
 * the browser.
 */
import { beforeEach, describe, expect, it } from "vitest";
import { isDriftDismissed, markDriftDismissed } from "@/web/docs/driftDismiss";

describe("driftDismiss", () => {
  beforeEach(() => sessionStorage.clear());

  it("starts clean and remembers a marked version", () => {
    expect(isDriftDismissed("1.0.0")).toBe(false);
    markDriftDismissed("1.0.0");
    expect(isDriftDismissed("1.0.0")).toBe(true);
  });

  it("scopes the memory to the warned extension version", () => {
    markDriftDismissed("1.0.0");
    expect(isDriftDismissed("2.0.0")).toBe(false);
  });

  it("ignores empty versions", () => {
    markDriftDismissed("");
    expect(isDriftDismissed("")).toBe(false);
  });
});
