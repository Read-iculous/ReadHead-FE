/**
 * GoodbyePage (F06): the terminal page after account deletion must stay a
 * dead end — exactly ONE outbound link (to /register), no portal entry
 * (the session is gone), plus the backup reminder the checklist expects.
 */
import { cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it } from "vitest";

import { GoodbyePage } from "@/web/pages/GoodbyePage";

afterEach(cleanup);

function renderPage(): void {
  render(
    <MemoryRouter initialEntries={["/goodbye"]}>
      <GoodbyePage />
    </MemoryRouter>,
  );
}

describe("GoodbyePage (F06)", () => {
  it("shows the neutral farewell + backup reminder", () => {
    renderPage();
    expect(screen.getByText("Tài khoản đã được xóa")).toBeTruthy();
    expect(screen.getByText(/dữ liệu dự phòng/)).toBeTruthy();
  });

  it("offers NO link back into the signed-in portal — only /register (F06-C2)", () => {
    renderPage();
    const hrefs = screen
      .getAllByRole("link")
      .map((a) => a.getAttribute("href"));
    expect(hrefs).toEqual(["/register"]);
  });
});
