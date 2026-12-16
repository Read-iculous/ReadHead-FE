/**
 * HeaderBar sign-out (L8) — the "Đăng xuất" control shows only while the
 * surface is signed in and a handler is wired; pressing it calls the
 * handler (local sign-out — the portal session is not revoked).
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

vi.mock("@/extension/sidepanel/components/ModelSelector", () => ({
  ModelSelector: () => null,
}));

import { HeaderBar } from "@/extension/sidepanel/components/HeaderBar";

afterEach(() => cleanup());

describe("HeaderBar — sign-out (L8)", () => {
  it("renders the sign-out button while authed and calls the handler", () => {
    const onSignOut = vi.fn();
    render(<HeaderBar view={null} online authed onClear={() => undefined} onSignOut={onSignOut} />);
    fireEvent.click(screen.getByRole("button", { name: "Đăng xuất tiện ích" }));
    expect(onSignOut).toHaveBeenCalledTimes(1);
  });

  it("hides it when signed out or when no handler is wired", () => {
    const { rerender } = render(
      <HeaderBar view={null} online authed={false} onClear={() => undefined} onSignOut={() => undefined} />,
    );
    expect(screen.queryByRole("button", { name: "Đăng xuất tiện ích" })).toBeNull();
    rerender(<HeaderBar view={null} online authed onClear={() => undefined} />);
    expect(screen.queryByRole("button", { name: "Đăng xuất tiện ích" })).toBeNull();
  });
});
