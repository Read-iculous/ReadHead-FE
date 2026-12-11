/**
 * RegisterPage tests (FE-38 §2.1 + validation F01 findings F-R1/F-R3):
 * confirm mismatch blocks the call; success NEVER enters the portal — it
 * navigates to the `/verify-email` pending view carrying the address; `409
 * EMAIL_ALREADY_EXISTS` keeps the neutral anti-enumeration copy as
 * defense-in-depth (the BE now answers 201-always); 429 → live countdown
 * from `Retry-After` with submit locked (parity with /login); the advisory
 * password checklist is live and names the byte limit; form values survive
 * a failure.
 */
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";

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

  it("429 → live countdown, submit disabled until the window expires (parity with /login)", async () => {
    vi.useFakeTimers();
    try {
      mocks.apiEnvelope.mockRejectedValue(
        new ApiError(
          429,
          { code: "RATE_LIMIT_EXCEEDED", detail: "Request rate limit exceeded" },
          3,
        ),
      );
      renderRegister();
      fireEvent.change(screen.getByLabelText("Email"), { target: { value: "new.reader@example.test" } });
      fireEvent.change(screen.getByLabelText("Mật khẩu"), { target: { value: "Sup3r-secret!" } });
      fireEvent.change(screen.getByLabelText("Nhập lại mật khẩu"), { target: { value: "Sup3r-secret!" } });
      fireEvent.click(screen.getByRole("button", { name: "Tạo tài khoản" }));
      await act(async () => {}); // flush the rejected register → banner + lock
      expect(screen.getByRole("alert").textContent).toContain("Thử lại sau 3s");
      const button = () =>
        screen.getByRole("button", { name: /Thử lại sau|Tạo tài khoản/ }) as HTMLButtonElement;
      expect(button().textContent).toContain("Thử lại sau");
      expect(button().disabled).toBe(true);
      // countdown ticks — validation F01-C6 regression guard (F-R1)
      await act(async () => {
        await vi.advanceTimersByTimeAsync(2_000);
      });
      expect(button().textContent).toContain("Thử lại sau 1s");
      expect(button().disabled).toBe(true);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1_100);
      });
      expect(button().textContent).toBe("Tạo tài khoản");
      expect(button().disabled).toBe(false);
    } finally {
      vi.useRealTimers();
    }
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
