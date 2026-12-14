/**
 * VerifyEmailPage (F05): token verify flow state machine —
 *  - valid token → "Đang xác thực…" then the verified view with the login CTA;
 *  - 400 VERIFICATION_TOKEN_* → the neutral invalid-link view + resend/back
 *    (i18n-mapped, never the raw BE English detail);
 *  - a hung server → bounded wait (F05-C9): failed state + network banner,
 *    never an infinite spinner.
 */
import { cleanup, render, screen } from "@testing-library/react";
import { act } from "react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  apiEnvelope: vi.fn(),
}));

vi.mock("@/shared/services/apiClient", () => ({
  // errorMessages.ts uses `error instanceof ApiError` — the mock must export
  // a class so the instanceof path stays well-defined.
  ApiError: class ApiError extends Error {
    status: number;
    code: string;
    field: string | null;
    retryAfter?: number;
    constructor(
      message: string,
      opts: { status?: number; code?: string; field?: string | null } = {},
    ) {
      super(message);
      this.status = opts.status ?? 0;
      this.code = opts.code ?? "UNKNOWN";
      this.field = opts.field ?? null;
    }
  },
  apiEnvelope: mocks.apiEnvelope,
}));

import { VerifyEmailPage } from "@/web/pages/auth/VerifyEmailPage";
import "@/shared/i18n";

afterEach(cleanup);

function renderPage(entry = "/verify-email"): void {
  render(
    <MemoryRouter initialEntries={[entry]}>
      <VerifyEmailPage />
    </MemoryRouter>,
  );
}

beforeEach(() => {
  mocks.apiEnvelope.mockReset();
});

describe("VerifyEmailPage — token flow (F05)", () => {
  it("valid token → verifying… then verified view with the /login CTA", async () => {
    mocks.apiEnvelope.mockResolvedValue({ data: { verified: true } });
    renderPage("/verify-email?token=good");
    expect(screen.getByText("Đang xác thực email…")).toBeTruthy();
    await screen.findByText("Email đã được xác thực");
    expect(screen.getByRole("link", { name: "Đến trang đăng nhập" })).toBeTruthy();
  });

  it("VERIFICATION_TOKEN_EXPIRED → neutral invalid view + resend + back (F05-C2)", async () => {
    mocks.apiEnvelope.mockRejectedValue(
      Object.assign(new Error("bad"), { status: 400, code: "VERIFICATION_TOKEN_EXPIRED", detail: "x" }),
    );
    renderPage("/verify-email?token=stale");
    // The copy shows both inline and inside the error banner.
    await screen.findAllByText("Liên kết xác thực không hợp lệ hoặc đã hết hạn.");
    expect(screen.getByRole("button", { name: /Gửi lại email/ })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Quay lại đăng nhập" })).toBeTruthy();
    // The BE English detail must NOT leak into the vi UI.
    expect(screen.queryByText("x")).toBeNull();
  });

  it("a hung server → bounded failed state, never an infinite spinner (F05-C9)", async () => {
    vi.useFakeTimers();
    try {
      mocks.apiEnvelope.mockReturnValue(new Promise(() => {}));
      renderPage("/verify-email?token=hangs");
      expect(screen.getByText("Đang xác thực email…")).toBeTruthy();
      await act(async () => {
        await vi.advanceTimersByTimeAsync(15_500);
      });
      expect(screen.queryByText("Đang xác thực email…")).toBeNull();
      expect(screen.getAllByText("Liên kết xác thực không hợp lệ hoặc đã hết hạn.").length).toBeGreaterThan(0);
      expect(screen.getByRole("link", { name: "Quay lại đăng nhập" })).toBeTruthy();
    } finally {
      vi.useRealTimers();
    }
  });
});
