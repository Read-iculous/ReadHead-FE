/**
 * Web entry regression test (FE-23 follow-up). The FE-20/21/22 suites all
 * wrapped routed pages in <MemoryRouter>, so a MISSING router at the real
 * entry (`main.tsx`) only ever crashed in an actual browser — a blank page
 * with "useRoutes() may be used only in the context of a <Router>".
 * This test executes the REAL entry module against jsdom and asserts the
 * tree actually mounts.
 */
import { beforeEach, describe, expect, it } from "vitest";

beforeEach(() => {
  document.body.innerHTML = '<div id="root"></div>';
});

describe("src/web/main.tsx (real browser entry)", () => {
  // The entry imports the ENTIRE router tree (docs, portal, admin pages);
  // in a parallel full-suite run that cold-import takes >5s, so this test
  // carries its own generous timeout instead of the 5s default.
  it("mounts the app into #root without crashing", { timeout: 20_000 }, async () => {
    await import("../main");
    // main() renders via a dynamic react-dom/client import — wait a tick.
    await new Promise<void>((resolve) => setTimeout(resolve, 50));
    const root = document.getElementById("root");
    expect(root?.childElementCount).toBeGreaterThan(0);
  });
});
