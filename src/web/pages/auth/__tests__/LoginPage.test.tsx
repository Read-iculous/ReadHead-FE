/**
 * LoginPage tests (Spec v2 §2, feature-audit findings F1/F2/F5):
 *  - 401 INVALID_CREDENTIALS → neutral banner; email kept, password wiped
 *    (E1c twin + F-L2 spec §2.2);
 *  - 422 field-level → inline on the attributed slot + focus moves there
 *    (F-R2/F-L3);
 *  - 403 EMAIL_NOT_VERIFIED → NAVIGATES to the verify-pending view carrying
 *    the address (never a generic banner — Spec §2 AC);
 *  - 429 RATE_LIMIT_EXCEEDED → live countdown from `Retry-After`, submit
 *    disabled until the window expires (Spec §2 AC — probe-audit F2);
 *  - success → the shared post-login pipeline routes to `/`.
 * OAuthButtons and the FE-37 handoff are stubbed — both have dedicated
 * coverage; these tests pin the password-form state machine.
 */
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes, useSearchParams } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";

const mocks = vi.hoisted(() => ({
  login: vi.fn(),
  attemptHandoff: vi.fn(),
}));

vi.mock("@/web/auth/useWebAuthStore", () => {
  const state = { login: mocks.login, user: { role: "user" } };
  const useWebAuthStore = Object.assign(
    (selector: (s: typeof state) => unknown) => selector(state),
    { getState: () => state },
  );
  return { useWebAuthStore };
});

vi.mock("@/web/auth/extensionHandoff", () => ({
  attemptHandoffToExtension: mocks.attemptHandoff,
}));

vi.mock("@/web/pages/auth/OAuthButtons", () => ({ OAuthButtons: () => null }));

import { ApiError } from "@/shared/services/apiClient";
import { LoginPage } from "@/web/pages/auth/LoginPage";

afterEach(cleanup);

function VerifyPendingProbe(): React.JSX.Element {
  const [params] = useSearchParams();
  return <p id="verify-probe">VERIFY-PENDING {params.get("email") ?? ""}</p>;
}

function renderLogin(initialEntry = "/login"): ReturnType<typeof render> {
  return render(
    <MemoryRouter initialEntries={[initialEntry]}>
      <Routes>
        <Route path="/login" element={<LoginPage />} />
        <Route path="/verify-email" element={<VerifyPendingProbe />} />
        <Route path="/" element={<p>HOME</p>} />
      </Routes>
    </MemoryRouter>,
  );
}

async function submit(user: ReturnType<typeof userEvent.setup>): Promise<void> {
  await user.type(screen.getByLabelText("Email"), "reader@readhead.test");
  await user.type(screen.getByLabelText("Mật khẩu"), "whatever-1");
  await user.click(screen.getByRole("button", { name: "Đăng nhập" }));
}

beforeEach(() => {
  mocks.login.mockReset();
  mocks.attemptHandoff.mockReset();
  mocks.attemptHandoff.mockResolvedValue(null);
});

describe("LoginPage (Spec v2 §2)", () => {
  it("401 INVALID_CREDENTIALS → neutral banner; email kept, password wiped (F-L2)", async () => {
    const user = userEvent.setup();
    mocks.login.mockRejectedValue(
      new ApiError(401, { code: "INVALID_CREDENTIALS", detail: "Incorrect email or password" }),
    );
    renderLogin();
    await submit(user);
    const banner = await screen.findByRole("alert");
    expect(banner.textContent).toContain("Email hoặc mật khẩu chưa đúng");
    expect((screen.getByLabelText("Email") as HTMLInputElement).value).toBe("reader@readhead.test");
    expect((screen.getByLabelText("Mật khẩu") as HTMLInputElement).value).toBe("");
  });

  it("422 field=password → inline error on the password slot only + focus moves there (F-R2/F-L3)", async () => {
    const user = userEvent.setup();
    mocks.login.mockRejectedValue(
      new ApiError(422, { code: "VALIDATION_ERROR", detail: "Invalid password", field: "password" }),
    );
    renderLogin();
    await submit(user);
    const inline = await screen.findByText("Mật khẩu chưa đạt yêu cầu (8–72 byte).");
    expect(inline).toBeTruthy();
    expect((screen.getByLabelText("Email") as HTMLInputElement).value).toBe("reader@readhead.test");
    expect(document.activeElement?.id).toBe("login-password");
  });

  it("403 EMAIL_NOT_VERIFIED → navigates to the verify-pending view with the email (never a generic banner)", async () => {
    const user = userEvent.setup();
    mocks.login.mockRejectedValue(
      new ApiError(403, {
        code: "EMAIL_NOT_VERIFIED",
        detail: "Verify your email address before signing in",
        // BE also sends can_resend — irrelevant to routing, present for parity
      } as never),
    );
    renderLogin();
    await submit(user);
    const probe = await screen.findByText(/VERIFY-PENDING/);
    expect(probe.textContent).toBe("VERIFY-PENDING reader@readhead.test");
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("429 → live countdown, submit disabled until the window expires", async () => {
    vi.useFakeTimers();
    try {
      mocks.login.mockRejectedValue(
        new ApiError(
          429,
          { code: "RATE_LIMIT_EXCEEDED", detail: "Request rate limit exceeded" },
          3,
        ),
      );
      renderLogin();
      fireEvent.change(screen.getByLabelText("Email"), { target: { value: "reader@readhead.test" } });
      fireEvent.change(screen.getByLabelText("Mật khẩu"), { target: { value: "whatever-1" } });
      fireEvent.click(screen.getByRole("button", { name: "Đăng nhập" }));
      await act(async () => {}); // flush the rejected login → banner + lock
      const banner = screen.getByRole("alert");
      expect(banner.textContent).toContain("Thử lại sau 3s");
      // the banner also renders a "Dismiss error" button — match the submit one
      const button = () =>
        screen.getByRole("button", { name: /Thử lại sau|Đăng nhập/ }) as HTMLButtonElement;
      expect(button().textContent).toContain("Thử lại sau");
      expect(button().disabled).toBe(true);
      // countdown ticks — probe-audit F2 regression guard
      await act(async () => {
        await vi.advanceTimersByTimeAsync(2_000);
      });
      expect(button().textContent).toContain("Thử lại sau 1s");
      expect(button().disabled).toBe(true);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1_100);
      });
      expect(button().textContent).toBe("Đăng nhập");
      expect(button().disabled).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it("success → shared post-login pipeline routes to /", async () => {
    const user = userEvent.setup();
    mocks.login.mockResolvedValue(undefined);
    renderLogin();
    await submit(user);
    await screen.findByText("HOME");
    expect(mocks.attemptHandoff).toHaveBeenCalledTimes(1);
  });

  it("?reset=ok → success notice confirming all other devices were signed out (F04-C2)", () => {
    renderLogin("/login?reset=ok");
    const notice = screen.getByRole("status");
    expect(notice.textContent).toContain("Mật khẩu đã được đặt lại");
    expect(notice.textContent).toContain("đã bị đăng xuất");
    // No error banner should be triggered by the confirmation param.
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("/login without ?reset=ok shows no reset notice", () => {
    renderLogin();
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("in-flight submit disables the button (no double-submit from the UI)", async () => {
    let release!: () => void;
    mocks.login.mockReturnValue(
      new Promise<void>((resolve) => {
        release = resolve;
      }),
    );
    renderLogin();
    const user = userEvent.setup();
    await user.type(screen.getByLabelText("Email"), "reader@readhead.test");
    await user.type(screen.getByLabelText("Mật khẩu"), "whatever-1");
    const button = screen.getByRole("button", { name: "Đăng nhập" }) as HTMLButtonElement;
    fireEvent.click(button);
    await screen.findByText("Đang đăng nhập…");
    expect(button.disabled).toBe(true);
    act(() => release());
    await screen.findByText("HOME");
  });
});
