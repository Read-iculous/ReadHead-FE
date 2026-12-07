import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { AppProvider } from "@/shared/components/AppProvider";

/**
 * FE-01 scaffold smoke check: the shared provider mounts and unmounts cleanly.
 * Real test suites (component/storage/auth) arrive with FE-23.
 */
describe("FE-01 scaffold", () => {
  it("AppProvider mounts children without crashing", () => {
    render(
      <AppProvider>
        <div>readhead-scaffold-ok</div>
      </AppProvider>,
    );
    expect(screen.getByText("readhead-scaffold-ok")).toBeTruthy();
  });
});
