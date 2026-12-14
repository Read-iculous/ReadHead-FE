/**
 * Auth form tests (FE-23, spec file `AuthForms.test.ts`) — in this Spec v2
 * rebuild the auth form surface is the web portal's LoginPage (FE-20):
 * validation + error states, in-flight discipline (no double-submit, form
 * values kept), and admin-vs-user post-login routing. The REAL zustand
 * store runs; only the token layer is mocked (the boundary the form owns).
 */
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { loginTokensMock, fetchMeMock } = vi.hoisted(() => ({
  loginTokensMock: vi.fn<() => Promise<number>>(),
  fetchMeMock: vi.fn<() => Promise<{ role: string }>>(),
}));

vi.mock("@/web/auth/tokenStore", () => ({
  getAccessToken: () => null,
  getRefreshToken: () => null,
  hasRefreshToken: () => false,
  setTokens: () => undefined,
  purgeTokens: () => undefined,
  loginTokens: loginTokensMock,
  refreshAccessToken: () => Promise.reject(new Error("not-tested-here")),
  fetchCurrentUser: fetchMeMock,
  logout: () => Promise.resolve(),
}));

import { ApiError } from "@/shared/services/apiClient";
import { useWebAuthStore } from "@/web/auth/useWebAuthStore";
import { LoginPage } from "@/web/pages/auth/LoginPage";

function renderLogin(): void {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={["/login"]}>
        <Routes>
          <Route path="/login" element={<LoginPage />} />
          {/* FE-38: regular users land on the Help Center home after login. */}
          <Route path="/" element={<p>HOME-PAGE</p>} />
          <Route path="/dashboard" element={<p>DASHBOARD-PAGE</p>} />
          <Route path="/admin" element={<p>ADMIN-PAGE</p>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

async function fillAndSubmit(user: ReturnType<typeof userEvent.setup>): Promise<void> {
  await user.type(screen.getByLabelText("Email"), "reader@example.test");
  await user.type(screen.getByLabelText("Mật khẩu"), "secret-pass");
  await user.click(screen.getByRole("button", { name: "Đăng nhập" }));
}

beforeEach(() => {
  loginTokensMock.mockReset();
  fetchMeMock.mockReset();
  useWebAuthStore.setState({ status: "anon", user: null });
});

afterEach(cleanup);

describe("LoginPage (AuthForms)", () => {
  it("submits the trimmed credentials and navigates to the Help Center home", async () => {
    loginTokensMock.mockResolvedValue(900);
    fetchMeMock.mockResolvedValue({ role: "user" });
    const user = userEvent.setup();
    renderLogin();
    await user.clear(screen.getByLabelText("Email"));
    await user.type(screen.getByLabelText("Email"), "  reader@example.test  ");
    await user.type(screen.getByLabelText("Mật khẩu"), "secret-pass");
    await user.click(screen.getByRole("button", { name: "Đăng nhập" }));
    await screen.findByText("HOME-PAGE");
    expect(loginTokensMock).toHaveBeenCalledWith("reader@example.test", "secret-pass");
    expect(useWebAuthStore.getState().status).toBe("authed");
  });

  it("surfaces 401 INVALID_CREDENTIALS; email kept, password wiped (F-L2)", async () => {
    loginTokensMock.mockRejectedValue(new ApiError(401, { code: "INVALID_CREDENTIALS", detail: "bad" }));
    const user = userEvent.setup();
    renderLogin();
    await fillAndSubmit(user);
    expect(await screen.findByText(/Email hoặc mật khẩu chưa đúng/)).toBeTruthy();
    expect((screen.getByLabelText("Email") as HTMLInputElement).value).toBe("reader@example.test");
    expect((screen.getByLabelText("Mật khẩu") as HTMLInputElement).value).toBe(""); // F-L2 (spec §2.2)
    expect(useWebAuthStore.getState().status).toBe("anon"); // no half state
  });

  it("disables double-submit while in flight", async () => {
    let resolveLogin: (() => void) | undefined;
    loginTokensMock.mockReturnValue(
      new Promise<number>((resolve) => {
        resolveLogin = () => resolve(900);
      }),
    );
    const user = userEvent.setup();
    renderLogin();
    await fillAndSubmit(user);
    expect((screen.getByRole("button", { name: "Đang đăng nhập…" }) as HTMLButtonElement).disabled).toBe(true);
    resolveLogin?.();
    await waitFor(() => {
      expect((screen.getByRole("button", { name: "Đăng nhập" }) as HTMLButtonElement).disabled).toBe(false);
    });
  });

  it("shows an offline-specific banner when the request never reaches the server", async () => {
    loginTokensMock.mockRejectedValue(new TypeError("fetch failed"));
    const user = userEvent.setup();
    renderLogin();
    await fillAndSubmit(user);
    expect(await screen.findByText(/Không thể kết nối máy chủ/)).toBeTruthy();
  });

  it("maps 422 VALIDATION_ERROR to field-level errors", async () => {
    loginTokensMock.mockRejectedValue(
      new ApiError(422, { code: "VALIDATION_ERROR", field: "email", detail: "invalid email" }),
    );
    const user = userEvent.setup();
    renderLogin();
    await fillAndSubmit(user);
    expect(await screen.findByText(/Kiểm tra định dạng email/)).toBeTruthy();
  });

  it("routes admins to /admin after login (role from GET /users/me)", async () => {
    loginTokensMock.mockResolvedValue(900);
    fetchMeMock.mockResolvedValue({ role: "admin" });
    const user = userEvent.setup();
    renderLogin();
    await fillAndSubmit(user);
    await screen.findByText("ADMIN-PAGE");
  });
});
