/**
 * OAuthButtons popup lifecycle (F03-C11): a popup that closes or hangs
 * without completing must surface a neutral notice and leave the button
 * usable; a popup that delivered its code (success) must NOT trigger the
 * close notice when it auto-closes right after the handoff.
 */
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { MemoryRouter } from "react-router-dom";

const mocks = vi.hoisted(() => ({
  exchange: vi.fn(),
  consume: vi.fn(() => true),
}));

vi.mock("@/web/auth/oauth", () => ({
  GOOGLE_CLIENT_ID: "", // keep the surface GitHub-only for this suite
  GITHUB_CLIENT_ID: "test-client-id",
  buildGitHubAuthorizeUrl: (state: string) =>
    `https://github.com/login/oauth/authorize?state=${state}`,
  consumeOAuthState: mocks.consume,
  createOAuthState: () => "state-123",
  exchangeGitHubCode: mocks.exchange,
  exchangeGoogleIdToken: vi.fn(),
  getAccessToken: () => null,
  getRefreshToken: () => null,
  isOAuthCodeMessage: (v: unknown) =>
    typeof v === "object" && v !== null && (v as { type?: string }).type === "READHEAD_OAUTH_CODE",
  loadGoogleIdentityScript: () => Promise.resolve(false),
}));

import { OAuthButtons } from "@/web/pages/auth/OAuthButtons";
import "@/shared/i18n";

afterEach(cleanup);

interface FakePopup {
  closed: boolean;
  close: ReturnType<typeof vi.fn>;
}

function renderButtons(): FakePopup {
  const popup: FakePopup = { closed: false, close: vi.fn() };
  vi.spyOn(window, "open").mockReturnValue(popup as unknown as Window);
  render(
    <MemoryRouter>
      <OAuthButtons />
    </MemoryRouter>,
  );
  return popup;
}

describe("OAuthButtons — popup lifecycle (C11)", () => {
  beforeEach(() => {
    mocks.exchange.mockReset();
    mocks.exchange.mockResolvedValue(undefined);
    mocks.consume.mockClear();
  });

  it("closing the popup without completing → neutral notice, button usable", async () => {
    vi.useFakeTimers();
    try {
      const popup = renderButtons();
      fireEvent.click(screen.getByRole("button", { name: /GitHub/ }));
      await act(async () => {});
      expect(screen.queryByRole("alert")).toBeNull();
      popup.closed = true;
      await act(async () => {
        await vi.advanceTimersByTimeAsync(600);
      });
      const banner = screen.getByRole("alert");
      expect(banner.textContent).toContain("Cửa sổ xác thực đã đóng");
      expect(
        (screen.getByRole("button", { name: /GitHub/ }) as HTMLButtonElement).disabled,
      ).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it("a hung popup times out at 120s → notice + the window is closed for the user", async () => {
    vi.useFakeTimers();
    try {
      const popup = renderButtons();
      fireEvent.click(screen.getByRole("button", { name: /GitHub/ }));
      await act(async () => {});
      await act(async () => {
        await vi.advanceTimersByTimeAsync(120_500);
      });
      expect(popup.close).toHaveBeenCalled();
      expect(screen.getByRole("alert").textContent).toContain("quá nhiều thời gian");
    } finally {
      vi.useRealTimers();
    }
  });

  it("a popup that delivered its code may auto-close WITHOUT the close notice", async () => {
    const popup = renderButtons();
    fireEvent.click(screen.getByRole("button", { name: /GitHub/ }));
    window.dispatchEvent(
      new MessageEvent("message", {
        origin: window.location.origin,
        data: { type: "READHEAD_OAUTH_CODE", provider: "github", code: "abc", state: "s" },
      }),
    );
    await waitFor(() => expect(mocks.exchange).toHaveBeenCalledWith("abc"));
    popup.closed = true; // callback page auto-closes after the handoff
    // The watcher polls at 500ms — give it a beat on real timers.
    await new Promise((r) => setTimeout(r, 700));
    expect(screen.queryByRole("alert")).toBeNull();
  });
});
