/**
 * SensitiveDataModal tests (FE-16) — two variants (edit / strong, NO Edit
 * path for page content), redacted content only, WCAG focus trap (focus in
 * on open, Tab cycles inside, Esc cancels).
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { SensitiveDataModal } from "@/shared/components/SensitiveDataModal";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

const MATCHES = [
  { redacted: "sk-****…12", type: "api-key" },
  { redacted: "p******d", type: "credential-assignment" },
];

function mount(overrides: Partial<Parameters<typeof SensitiveDataModal>[0]> = {}): void {
  render(
    <SensitiveDataModal
      variant="edit"
      redactedPreview="sk-****…12 found in text"
      matches={MATCHES}
      onEdit={vi.fn()}
      onOverride={vi.fn()}
      onCancel={vi.fn()}
      {...overrides}
    />,
  );
}

afterEach(cleanup);

describe("variants", () => {
  it("edit variant shows Edit & Remove + BE preview + redacted matches", () => {
    mount();
    expect(screen.getByRole("button", { name: "Chỉnh sửa & xóa" })).toBeTruthy();
    expect(screen.getByText("Máy chủ: sk-****…12 found in text")).toBeTruthy();
    // Raw secret material must never appear (redacted copies only).
    expect(document.body.textContent).not.toContain("sk-abc123def");
  });

  it("strong variant (page content) has NO Edit path and shows the audit disclaimer", () => {
    mount({ variant: "strong", onEdit: undefined });
    expect(screen.queryByRole("button", { name: "Chỉnh sửa & xóa" })).toBeNull();
    expect(screen.getAllByText(/audit log/i).length).toBeGreaterThan(0);
  });
});

describe("actions", () => {
  it("Edit / Override / Cancel each fire exactly the right callback", () => {
    const onEdit = vi.fn();
    const onOverride = vi.fn();
    const onCancel = vi.fn();
    mount({ onEdit, onOverride, onCancel });
    fireEvent.click(screen.getByRole("button", { name: "Chỉnh sửa & xóa" }));
    expect(onEdit).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "Vẫn gửi (ghi audit log)" }));
    expect(onOverride).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "Hủy" }));
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it("override is disabled while busy (never double-submits)", () => {
    mount({ overrideBusy: true });
    expect(
      (screen.getByRole("button", { name: "Đang gửi…" }) as HTMLButtonElement).disabled,
    ).toBe(true);
  });
});

describe("focus trap (WCAG 2.1)", () => {
  it("moves focus into the dialog on open (first actionable control)", () => {
    mount();
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Chỉnh sửa & xóa" }));
  });

  it("cycles Tab INSIDE the dialog and Esc cancels", () => {
    const onCancel = vi.fn();
    mount({ onCancel });
    const buttons = Array.from(document.querySelectorAll<HTMLButtonElement>("button"));
    buttons[0].focus();
    // Tab on the LAST control wraps to the first.
    buttons[buttons.length - 1].focus();
    fireEvent.keyDown(screen.getByRole("alertdialog"), { key: "Tab" });
    expect(document.activeElement).toBe(buttons[0]);
    // Shift+Tab on the FIRST wraps to the last.
    fireEvent.keyDown(screen.getByRole("alertdialog"), { key: "Tab", shiftKey: true });
    expect(document.activeElement).toBe(buttons[buttons.length - 1]);
    // Esc closes back to the composer (draft intact — handled by the parent).
    fireEvent.keyDown(screen.getByRole("alertdialog"), { key: "Escape" });
    expect(onCancel).toHaveBeenCalledTimes(1);
  });
});
