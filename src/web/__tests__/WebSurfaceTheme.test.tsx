import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { Link, MemoryRouter } from "react-router-dom";
import { WebSurfaceTheme } from "../WebSurfaceTheme";

beforeEach(() => {
  document.documentElement.setAttribute("data-surface", "web");
});

afterEach(() => {
  cleanup();
  for (const attribute of ["data-surface", "data-theme", "data-contrast"]) {
    document.documentElement.removeAttribute(attribute);
  }
});

describe("WebSurfaceTheme", () => {
  it("uses extension tokens without replacing the saved theme or contrast", () => {
    document.documentElement.setAttribute("data-theme", "dark");
    document.documentElement.setAttribute("data-contrast", "high");
    const view = render(
      <MemoryRouter initialEntries={["/admin/telemetry"]}>
        <WebSurfaceTheme />
      </MemoryRouter>,
    );
    expect(document.documentElement.dataset.surface).toBe("portal");
    expect(document.documentElement.dataset.theme).toBe("dark");
    expect(document.documentElement.dataset.contrast).toBe("high");
    view.unmount();
    expect(document.documentElement.dataset.surface).toBe("web");
  });

  it("restores the main site's palette when navigating out of the portal", async () => {
    const user = userEvent.setup();
    render(
      <MemoryRouter initialEntries={["/"]}>
        <WebSurfaceTheme />
        <Link to="/dashboard">Dashboard</Link>
        <Link to="/docs/installation">Help</Link>
        <Link to="/login">Login</Link>
        <Link to="/">Home</Link>
      </MemoryRouter>,
    );
    expect(document.documentElement.dataset.surface).toBe("web");
    await user.click(screen.getByRole("link", { name: "Dashboard" }));
    expect(document.documentElement.dataset.surface).toBe("portal");
    await user.click(screen.getByRole("link", { name: "Help" }));
    expect(document.documentElement.dataset.surface).toBe("web");
    await user.click(screen.getByRole("link", { name: "Login" }));
    expect(document.documentElement.dataset.surface).toBe("portal");
    await user.click(screen.getByRole("link", { name: "Home" }));
    expect(document.documentElement.dataset.surface).toBe("web");
  });

  it("does not treat similarly named routes as public help", () => {
    render(
      <MemoryRouter initialEntries={["/docs-settings"]}>
        <WebSurfaceTheme />
      </MemoryRouter>,
    );
    expect(document.documentElement.dataset.surface).toBe("portal");
  });
});
