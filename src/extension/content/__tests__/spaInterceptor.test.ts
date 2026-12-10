import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installSpaInterceptor } from "@/extension/content/spaInterceptor";

describe("spaInterceptor (FE-08)", () => {
  let urlChanges: string[];
  let uninstall: () => void;

  beforeEach(() => {
    vi.useFakeTimers();
    urlChanges = [];
    uninstall = installSpaInterceptor({
      onUrlChange: (url) => urlChanges.push(url),
      debounceMs: 250,
    });
  });

  afterEach(() => {
    uninstall();
    vi.useRealTimers();
  });

  it("fires on history.pushState within the 250ms debounce", () => {
    window.history.pushState({}, "", "/article-b");
    expect(urlChanges).toEqual([]); // not yet — debounce running

    vi.advanceTimersByTime(250);
    expect(urlChanges).toEqual([window.location.origin + "/article-b"]);

    window.history.replaceState({}, "", "/article-b?x=1");
    vi.advanceTimersByTime(250);
    expect(urlChanges).toHaveLength(2);
  });

  it("deduplicates: same URL after several mutations fires once", () => {
    window.history.pushState({}, "", "/same");
    window.history.replaceState({}, "", "/same");
    window.dispatchEvent(new PopStateEvent("popstate"));
    vi.advanceTimersByTime(1000);

    expect(urlChanges).toHaveLength(1);
  });

  it("ignores non-URL changes (title-only) but title mutation schedules a check", () => {
    // Only the <title> changed → URL unchanged → no event after debounce.
    document.title = "New Title";
    vi.advanceTimersByTime(300);
    expect(urlChanges).toHaveLength(0);
  });

  it("fires on popstate and hashchange events", () => {
    window.history.pushState({}, "", "/popstate-target");
    vi.advanceTimersByTime(300);
    expect(urlChanges).toHaveLength(1);

    window.dispatchEvent(new PopStateEvent("popstate"));
    window.dispatchEvent(new Event("hashchange"));
    vi.advanceTimersByTime(300);

    // Both flushed into one debounce window with an unchanged URL → deduped.
    expect(urlChanges).toHaveLength(1);
  });

  it("uninstall restores the original history methods and stops events", () => {
    const originalPush = window.history.pushState.bind(window.history);
    uninstall();

    window.history.pushState({}, "", "/after-uninstall");
    vi.advanceTimersByTime(300);
    expect(urlChanges).toHaveLength(0);

    // History still functional (original preserved).
    expect(() => originalPush({}, "", "/")).not.toThrow();
  });

  it("requests the MAIN-world patch at install (bug #9) and honors its event", () => {
    uninstall();
    const requestMainWorldPatch = vi.fn();
    uninstall = installSpaInterceptor({
      onUrlChange: (url) => urlChanges.push(url),
      debounceMs: 250,
      requestMainWorldPatch,
    });

    // The main-world patch request goes out exactly once, at install.
    expect(requestMainWorldPatch).toHaveBeenCalledTimes(1);

    // The page world mirrors a pushState back as a DOM CustomEvent — that
    // crosses the world boundary and must drive onUrlChange.
    window.history.pushState({}, "", "/main-world-nav"); // patched world: fires once
    document.dispatchEvent(new CustomEvent("readhead:spa-url")); // main-world mirror
    vi.advanceTimersByTime(300);
    expect(urlChanges).toEqual([window.location.origin + "/main-world-nav"]);
  });
});
