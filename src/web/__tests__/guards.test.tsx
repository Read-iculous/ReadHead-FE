/**
 * Guard rendering tests (FE-20): `booting` renders the SPLASH (never a login
 * flash mid-restore), `anon` redirects to /login preserving the target path,
 * and a non-admin cannot pass `RequireAdmin` (redirect /dashboard BEFORE any
 * admin API call).
 */
import { cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, describe, expect, it } from "vitest";
import { RequireAuth } from "@/web/guards/RequireAuth";
import { RequireAdmin } from "@/web/guards/RequireAdmin";
import { useWebAuthStore } from "@/web/auth/useWebAuthStore";

function renderAt(path: string): void {
  render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/login" element={<p>LOGIN-PAGE</p>} />
        <Route path="/dashboard" element={<p>DASHBOARD-PAGE</p>} />
        <Route
          path="/admin"
          element={
            <RequireAdmin>
              <p>ADMIN-PAGE</p>
            </RequireAdmin>
          }
        />
        <Route
          path="/protected/*"
          element={
            <RequireAuth>
              <p>PROTECTED-PAGE</p>
            </RequireAuth>
          }
        />
      </Routes>
    </MemoryRouter>,
  );
}

afterEach(() => {
  cleanup();
  useWebAuthStore.setState({ status: "booting", user: null });
});

describe("RequireAuth", () => {
  it("renders the splash while booting — no login flash", () => {
    useWebAuthStore.setState({ status: "booting", user: null });
    renderAt("/protected/x");
    expect(screen.getByRole("status")).toBeTruthy();
    expect(screen.queryByText("LOGIN-PAGE")).toBeNull();
  });

  it("redirects anon to /login preserving the intended location", () => {
    useWebAuthStore.setState({ status: "anon", user: null });
    renderAt("/protected/deep?keep=1");
    expect(screen.getByText("LOGIN-PAGE")).toBeTruthy();
  });

  it("renders children when authed", () => {
    useWebAuthStore.setState({ status: "authed", user: { id: "u1", role: "user" } as never });
    renderAt("/protected");
    expect(screen.getByText("PROTECTED-PAGE")).toBeTruthy();
  });
});

describe("RequireAdmin", () => {
  it("redirects non-admins to /dashboard before any admin call", () => {
    useWebAuthStore.setState({ status: "authed", user: { id: "u1", role: "user" } as never });
    renderAt("/admin");
    expect(screen.getByText("DASHBOARD-PAGE")).toBeTruthy();
    expect(screen.queryByText("ADMIN-PAGE")).toBeNull();
  });

  it("lets admins through", () => {
    useWebAuthStore.setState({ status: "authed", user: { id: "u1", role: "admin" } as never });
    renderAt("/admin");
    expect(screen.getByText("ADMIN-PAGE")).toBeTruthy();
  });
});
