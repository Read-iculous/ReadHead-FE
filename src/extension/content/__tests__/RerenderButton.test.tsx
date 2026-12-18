/**
 * RerenderButton tests (BE-38) — visibility gate, pending lock, active-state
 * label flip and the toggle callback (the ONLY re-render trigger; owner
 * decision 18/12).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { mountRerenderButton, RerenderButton } from "@/extension/content/RerenderButton";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

beforeEach(() => {
  document.body.innerHTML = "";
});

afterEach(() => {
  cleanup();
  document.body.innerHTML = "";
});

describe("RerenderButton component", () => {
  const ARIA = "Re-render trang với cấu hình đã lưu";

  it("renders the idle label and fires onToggle on click", () => {
    const onToggle = vi.fn();
    render(<RerenderButton active={false} pending={false} onToggle={onToggle} />);
    const button = screen.getByRole("button", { name: ARIA });
    expect(button.textContent).toBe("Re-render trang");
    fireEvent.click(button);
    expect(onToggle).toHaveBeenCalledTimes(1);
  });

  it("flips the label while active (aria-pressed)", () => {
    render(<RerenderButton active={true} pending={false} onToggle={() => undefined} />);
    const button = screen.getByRole("button", { name: ARIA });
    expect(button.textContent).toBe("Tắt re-render");
    expect(button.getAttribute("aria-pressed")).toBe("true");
  });

  it("disables itself while laying out (pending)", () => {
    render(<RerenderButton active={false} pending={true} onToggle={() => undefined} />);
    const button = screen.getByRole("button", { name: ARIA });
    expect(button.textContent).toBe("Đang kết xuất…");
    expect((button as HTMLButtonElement).disabled).toBe(true);
  });
});

describe("mountRerenderButton controller", () => {
  function makeShadow(): ShadowRoot {
    const host = document.createElement("div");
    document.body.appendChild(host);
    return host.attachShadow({ mode: "open" });
  }

  it("visibility gate: hidden until setVisible(true); active keeps it mounted", () => {
    const shadow = makeShadow();
    const controller = mountRerenderButton({ shadow, onToggle: () => undefined });
    expect(shadow.querySelector("[data-rh-rerender-button]")).toBeNull();

    act(() => controller.setVisible(true));
    expect(shadow.querySelector("[data-rh-rerender-button]")).not.toBeNull();

    act(() => controller.setVisible(false));
    expect(shadow.querySelector("[data-rh-rerender-button]")).toBeNull();
  });

  it("setActive / setPending drive the label + disabled state", () => {
    const onToggle = vi.fn();
    const shadow = makeShadow();
    const controller = mountRerenderButton({ shadow, onToggle });

    act(() => {
      controller.setVisible(true);
      controller.setPending(true);
    });
    const pending = shadow.querySelector("[data-rh-rerender-button]") as HTMLButtonElement;
    expect(pending.disabled).toBe(true);

    act(() => controller.setActive(true));
    const active = shadow.querySelector("[data-rh-rerender-button]") as HTMLButtonElement;
    expect(active.disabled).toBe(false);
    expect(active.getAttribute("data-rh-rerender-active")).toBe("true");
    expect(active.getAttribute("aria-pressed")).toBe("true");
  });
});
