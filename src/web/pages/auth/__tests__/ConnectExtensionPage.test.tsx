/**
 * FE-37 /connect-extension page tests (ui/web-dashboard.md §2.6).
 *
 * Scenarios: anonymous → sign-in prompt; authed + no extension → guidance
 * with the handoff UI HIDDEN; authed + extension → explicit "Kết nối" button
 * delivering the handoff; delivery failure → the handoff.html fallback.
 */
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const handoffMock = vi.hoisted(() => ({
  detectExtension: vi.fn<() => Promise<string | null>>(),
  sendTokenHandoff: vi.fn<() => Promise<boolean>>(),
  buildHandoffFallbackUrl: vi.fn<() => string>(),
  attemptHandoffToExtension: vi.fn<() => Promise<unknown>>(),
}));

vi.mock("@/web/auth/extensionHandoff", () => ({
  detectExtension: handoffMock.detectExtension,
  sendTokenHandoff: handoffMock.sendTokenHandoff,
  buildHandoffFallbackUrl: handoffMock.buildHandoffFallbackUrl,
  attemptHandoffToExtension: handoffMock.attemptHandoffToExtension,
}));

vi.mock("@/web/auth/tokenStore", () => ({
  getAccessToken: vi.fn(() => "access-token-value"),
  getRefreshToken: vi.fn(() => "refresh-token-value"),
}));

import { ConnectExtensionPage } from "@/web/pages/auth/ConnectExtensionPage";
import { useWebAuthStore } from "@/web/auth/useWebAuthStore";

function renderPage(): void {
  render(
    <MemoryRouter initialEntries={["/connect-extension"]}>
      <ConnectExtensionPage />
    </MemoryRouter>,
  );
}

beforeEach(() => {
  handoffMock.detectExtension.mockReset();
  handoffMock.sendTokenHandoff.mockReset();
  handoffMock.buildHandoffFallbackUrl.mockReset();
  handoffMock.attemptHandoffToExtension.mockReset();
});

afterEach(() => {
  cleanup();
  useWebAuthStore.setState({ status: "anon", user: null });
});

describe("ConnectExtensionPage", () => {
  it("prompts anonymous visitors to sign in first", () => {
    useWebAuthStore.setState({ status: "anon", user: null });
    renderPage();
    expect(screen.getByText("Bạn chưa đăng nhập.")).toBeTruthy();
    expect(screen.getByRole("link", { name: /Đăng nhập để kết nối extension/ })).toBeTruthy();
  });

  it("hides the handoff UI and shows install guidance when no extension is detected", async () => {
    useWebAuthStore.setState({ status: "authed", user: null });
    handoffMock.detectExtension.mockResolvedValue(null);
    renderPage();
    await waitFor(() => expect(screen.getByText(/Chưa phát hiện extension ReadHead/)).toBeTruthy());
    expect(screen.queryByRole("button", { name: "Kết nối với extension" })).toBeNull();
  });

  it("delivers the handoff through the explicit button", async () => {
    useWebAuthStore.setState({ status: "authed", user: null });
    handoffMock.detectExtension.mockResolvedValue("ext-1");
    handoffMock.sendTokenHandoff.mockResolvedValue(true);
    renderPage();
    const button = await screen.findByRole("button", { name: "Kết nối với extension" });
    fireEvent.click(button);
    await waitFor(() => expect(screen.getByText("Đã kết nối extension!")).toBeTruthy());
    expect(handoffMock.sendTokenHandoff).toHaveBeenCalledWith("ext-1", {
      access_token: "access-token-value",
      refresh_token: "refresh-token-value",
      expires_in: 3600,
    });
  });

  it("offers the handoff page fallback when delivery fails", async () => {
    useWebAuthStore.setState({ status: "authed", user: null });
    handoffMock.detectExtension.mockResolvedValue("ext-2");
    handoffMock.sendTokenHandoff.mockResolvedValue(false);
    handoffMock.buildHandoffFallbackUrl.mockReturnValue(
      "chrome-extension://ext-2/src/extension/handoff/index.html#access=…",
    );
    const assign = vi.fn();
    const originalLocation = window.location;
    Object.defineProperty(window, "location", {
      value: { ...originalLocation, assign },
      writable: true,
      configurable: true,
    });
    try {
      renderPage();
      const button = await screen.findByRole("button", { name: "Kết nối với extension" });
      fireEvent.click(button);
      await waitFor(() => expect(screen.getByText(/Cần một bước cuối cùng/)).toBeTruthy());
      fireEvent.click(screen.getByRole("button", { name: /Mở ReadHand để hoàn tất/ }));
      await waitFor(() => expect(assign).toHaveBeenCalledWith("chrome-extension://ext-2/src/extension/handoff/index.html#access=…"));
    } finally {
      Object.defineProperty(window, "location", {
        value: originalLocation,
        writable: true,
        configurable: true,
      });
    }
  });
});
