/**
 * ProactiveHintChip tests (FE-10) — chip rendering, Simplify dispatch,
 * Escape-dismiss and the imperative controller's hide-vs-dismiss semantics.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import {
  mountProactiveHintChip,
  ProactiveHintChip,
  type ProactiveHintData,
} from "@/extension/content/ProactiveHintChip";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

const DATA: ProactiveHintData = {
  hint: "Đây là khái niệm then chốt của chương.",
  paragraph: "đoạn dài để đơn giản hóa",
};

beforeEach(() => {
  document.body.innerHTML = "";
});

afterEach(() => {
  cleanup();
  document.body.innerHTML = "";
});

describe("ProactiveHintChip (FE-10)", () => {
  it("renders the hint verbatim and the canonical Simplify action", () => {
    render(
      <ProactiveHintChip
        data={DATA}
        onSimplify={() => undefined}
        onDismiss={() => undefined}
      />,
    );
    expect(screen.getByText("Đây là khái niệm then chốt của chương.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Đơn giản hóa đoạn này" })).toBeTruthy();
  });

  it("dispatches simplify with the triggering paragraph", () => {
    const onSimplify = vi.fn();
    render(
      <ProactiveHintChip
        data={DATA}
        onSimplify={onSimplify}
        onDismiss={() => undefined}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Đơn giản hóa đoạn này" }));
    expect(onSimplify).toHaveBeenCalledWith("đoạn dài để đơn giản hóa");
  });

  it("Escape dismisses the chip", () => {
    const onDismiss = vi.fn();
    const { container } = render(
      <ProactiveHintChip
        data={DATA}
        onSimplify={() => undefined}
        onDismiss={onDismiss}
      />,
    );
    fireEvent.keyDown(container.firstElementChild as HTMLElement, { key: "Escape" });
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });

  it("the X control fires chip-level dismiss (tracker cooldown)", () => {
    const onDismiss = vi.fn();
    render(
      <ProactiveHintChip
        data={DATA}
        onSimplify={() => undefined}
        onDismiss={onDismiss}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Ẩn gợi ý" }));
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });
});

describe("mountProactiveHintChip controller", () => {
  function makeShadow(): ShadowRoot {
    const host = document.createElement("div");
    document.body.appendChild(host);
    return host.attachShadow({ mode: "open" });
  }

  it("show/isVisible/dismiss/hide lifecycle with cooldown semantics", () => {
    const onDismiss = vi.fn();
    const shadow = makeShadow();
    const controller = mountProactiveHintChip({
      shadow,
      onSimplify: () => undefined,
      onDismiss,
    });

    expect(controller.isVisible()).toBe(false);
    controller.dismiss(); // nothing visible → no cooldown
    expect(onDismiss).not.toHaveBeenCalled();

    act(() => controller.show(DATA));
    expect(controller.isVisible()).toBe(true);
    expect(shadow.querySelector("[data-rh-proactive-chip]")).not.toBeNull();

    // hide() = consumed by its own action → NO cooldown callback.
    act(() => controller.hide());
    expect(controller.isVisible()).toBe(false);
    expect(onDismiss).not.toHaveBeenCalled();

    // dismiss() = user rejection → fires the tracker cooldown.
    act(() => controller.show(DATA));
    act(() => controller.dismiss());
    expect(controller.isVisible()).toBe(false);
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });
});
