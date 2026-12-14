/**
 * ProactiveHintChip tests (FE-10) — chip rendering, Simplify dispatch,
 * dismiss vs insight-dismiss callbacks and the imperative controller's
 * hide-vs-dismiss semantics.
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
  insight: { domain_difficulty: "high", suggested_action: "quiz" },
};

beforeEach(() => {
  document.body.innerHTML = "";
});

afterEach(() => {
  cleanup();
  document.body.innerHTML = "";
});

describe("ProactiveHintChip (FE-10)", () => {
  it("renders the hint verbatim, the canonical Simplify action and the insight line", () => {
    render(
      <ProactiveHintChip
        data={DATA}
        onSimplify={() => undefined}
        onDismiss={() => undefined}
        onDismissInsight={() => undefined}
      />,
    );
    expect(screen.getByText("Đây là khái niệm then chốt của chương.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Đơn giản hóa đoạn này" })).toBeTruthy();
    // Insight line present with its own Dismiss control.
    expect(screen.getByText(/mức độ khó cao/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Ẩn" })).toBeTruthy();
  });

  it("omits the insight line when the response carries no insight (normal case)", () => {
    render(
      <ProactiveHintChip
        data={{ ...DATA, insight: null }}
        onSimplify={() => undefined}
        onDismiss={() => undefined}
        onDismissInsight={() => undefined}
      />,
    );
    expect(screen.queryByText(/mức độ khó/)).toBeNull();
  });

  it("dispatches simplify with the triggering paragraph", () => {
    const onSimplify = vi.fn();
    render(
      <ProactiveHintChip
        data={DATA}
        onSimplify={onSimplify}
        onDismiss={() => undefined}
        onDismissInsight={() => undefined}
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
        onDismissInsight={() => undefined}
      />,
    );
    fireEvent.keyDown(container.firstElementChild as HTMLElement, { key: "Escape" });
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });

  it("chip-dismiss vs insight-dismiss hit different callbacks", () => {
    const onDismiss = vi.fn();
    const onDismissInsight = vi.fn();
    render(
      <ProactiveHintChip
        data={DATA}
        onSimplify={() => undefined}
        onDismiss={onDismiss}
        onDismissInsight={onDismissInsight}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Ẩn gợi ý" })); // X button
    expect(onDismiss).toHaveBeenCalledTimes(1);
    expect(onDismissInsight).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Ẩn" })); // insight control
    expect(onDismissInsight).toHaveBeenCalledTimes(1);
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
      onDismissInsight: () => undefined,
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
