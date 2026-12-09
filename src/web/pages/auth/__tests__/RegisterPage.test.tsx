/**
 * RegisterPage tests (FE-38 §2.1): confirm mismatch blocks the call; success
 * NEVER enters the portal — it navigates to the `/verify-email` pending view
 * carrying the address; `409 EMAIL_ALREADY_EXISTS` uses the neutral
 * anti-enumeration copy; the advisory password checklist is live; form
 * values survive a failure.
 */
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  apiEnvelope: vi.fn(),
}));

vi.mock("@/shared/services/apiClient", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/shared/services/apiClient")>();
  return { ...actual, apiEnvelope: mocks.apiEnvelope };
});

import { ApiError } from "@/shared/services/apiClient";
import { RegisterPage } from "@/web/pages/auth/RegisterPage";

afterEach(cleanup);

function renderRegister(): void {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={["/register"]}>
        <Routes>
          <Route path="/register" element={<RegisterPage />} />
          <Route path="/verify-email" element={<p>VERIFY-PENDING</p>} />
          <Route path="/login" element={<p>LOGIN-PAGE</p>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

async function fill(user: ReturnType<typeof userEvent.setup>, overrides: { confirm?: string } = {}): Promise<void> {
  await user.type(screen.getByLabelText("Email"), "new.reader@example.test");
  await user.type(screen.getByLabelText("Mật khẩu"), "Sup3r-secret!");
  await user.type(screen.getByLabelText("Nhập lại mật khẩu"), overrides.confirm ?? "Sup3r-secret!");
}

beforeEach(() => {
  mocks.apiEnvelope.mockReset();
});

describe("RegisterPage (FE-38)", () => {
  it("shows the live advisory password checklist", async () => {
    const user = userEvent.setup();
    renderRegister();
    const hint = screen.getByRole("list");
    expect(hint.textContent).toContain("Ít nhất 8 ký tự");
    await user.type(screen.getByLabelText("Mật khẩu"), "abc");
    // Advisory only — never blocks typing; BE remains the authority.
    expect((screen.getByLabelText("Mật khẩu") as HTMLInputElement).value).toBe("abc");
  });

  it("blocks a confirm mismatch client-side without calling the API", async () => {
    const user = userEvent.setup();
    renderRegister();
    await fill(user, { confirm: "different" });
    await user.click(screen.getByRole("button", { name: "Tạo tài khoản" }));
    expect(screen.getByText("Mật khẩu nhập lại chưa khớp.")).toBeTruthy();
    expect(mocks.apiEnvelope).not.toHaveBeenCalled();
  });

  it("navigates to the verify-pending view with the email on success (never the portal)", async () => {
    const user = userEvent.setup();
    mocks.apiEnvelope.mockResolvedValue({ status: 201, data: { id: "u1", email: "new.reader@example.test" } });
    renderRegister();
    await fill(user);
    await user.click(screen.getByRole("button", { name: "Tạo tài khoản" }));
    expect(await screen.findByText("VERIFY-PENDING")).toBeTruthy();
    expect(mocks.apiEnvelope).toHaveBeenCalledWith(
      "/auth/register",
      expect.objectContaining({
        method: "POST",
        public: true,
        json: expect.objectContaining({ email: "new.reader@example.test" }),
      }),
    );
  });

  it("uses the neutral anti-enumeration copy for 409 EMAIL_ALREADY_EXISTS", async () => {
    const user = userEvent.setup();
    mocks.apiEnvelope.mockRejectedValue(
      new ApiError(409, { code: "EMAIL_ALREADY_EXISTS", detail: "Email already exists." }),
    );
    renderRegister();
    await fill(user);
    await user.click(screen.getByRole("button", { name: "Tạo tài khoản" }));
    const banner = await screen.findByRole("alert");
    expect(banner.textContent).toContain("có thể đã tồn tại");
    expect(banner.textContent).not.toContain("đã được sử dụng");
  });

  it("keeps the form values after a failed submit", async () => {
    const user = userEvent.setup();
    mocks.apiEnvelope.mockRejectedValue(new ApiError(422, { code: "VALIDATION_ERROR", detail: "bad input" }));
    renderRegister();
    await fill(user);
    await user.click(screen.getByRole("button", { name: "Tạo tài khoản" }));
    await waitFor(() => expect(screen.getByText("Kiểm tra định dạng email.")).toBeTruthy());
    expect((screen.getByLabelText("Mật khẩu") as HTMLInputElement).value).toBe("Sup3r-secret!");
    expect((screen.getByRole("button", { name: "Tạo tài khoản" }) as HTMLButtonElement).disabled).toBe(false);
  });
});
