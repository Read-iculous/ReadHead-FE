/**
 * ErrorBanner regression (F04-C2, real-stack probe 2026-12-12): caller
 * children MUST render. The original implementation passed children only via
 * the {...props} spread — the JSX transform emits its own static
 * `children:[…]` AFTER the spread, silently overwriting props.children, so
 * every action button (Retry / deep-link vault / Copy) vanished in the DOM.
 */
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { ErrorBanner } from "./error-banner";

describe("ErrorBanner", () => {
  it("renders title and description", () => {
    render(<ErrorBanner title="Đã xảy ra lỗi." description="Mã: UPSTREAM_AI_ERROR" />);
    expect(screen.getByText("Đã xảy ra lỗi.")).toBeTruthy();
    expect(screen.getByText("Mã: UPSTREAM_AI_ERROR")).toBeTruthy();
  });

  it("renders caller children (action buttons) — regression guard", () => {
    render(
      <ErrorBanner title="Chưa có API key đang bật cho provider này.">
        <button type="button">Mở Cài đặt (vault)</button>
      </ErrorBanner>,
    );
    expect(screen.getByRole("button", { name: "Mở Cài đặt (vault)" })).toBeTruthy();
  });

  it("renders the dismiss button when onDismiss is provided", () => {
    render(
      <ErrorBanner title="Lỗi" onDismiss={() => undefined}>
        <span>nội dung</span>
      </ErrorBanner>,
    );
    expect(screen.getByRole("button", { name: "Dismiss error" })).toBeTruthy();
    expect(screen.getByText("nội dung")).toBeTruthy();
  });
});
