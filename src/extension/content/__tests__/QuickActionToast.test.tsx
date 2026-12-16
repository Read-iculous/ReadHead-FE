/**
 * FE-33 — QuickActionToast: single-slot toast with progress, streamed text,
 * generation guard (close/replace never corrupts a running stream's UI),
 * scroll-away auto-hide and FE-14 thumbs.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mountQuickActionToast, type QuickActionToastController, type QuickActionToastState } from "@/extension/content/QuickActionToast";
import { act, cleanup, fireEvent, waitFor } from "@testing-library/react";
import { api } from "@/shared/services/apiClient";

vi.mock("@/shared/services/apiClient", () => ({
  api: vi.fn().mockResolvedValue({}),
}));

const base: QuickActionToastState = {
  actionLabel: "Giải thích",
  status: "streaming",
  text: "",
  errorDetail: null,
  messageId: null,
};

/** Wrap imperative controller calls in act() so React flushes renders. */
function actWrapped(controller: QuickActionToastController): QuickActionToastController {
  let lastBegin = 0;
  return {
    begin: (state) => {
      act(() => {
        lastBegin = controller.begin(state);
      });
      return lastBegin;
    },
    update: (gen, state) => {
      act(() => {
        controller.update(gen, state);
      });
    },
    dismiss: () => {
      act(() => {
        controller.dismiss();
      });
    },
    isVisible: () => controller.isVisible(),
  };
}

function host(): ShadowRoot {
  const container = document.createElement("div");
  document.body.appendChild(container);
  return container.attachShadow({ mode: "open" });
}

beforeEach(() => {
  document.body.innerHTML = "";
  vi.mocked(api).mockClear();
});

afterEach(() => {
  cleanup();
  document.body.innerHTML = "";
});

describe("single-slot lifecycle (Spec v2 §3.3)", () => {
  it("begin shows the toast with the streaming progress bar; new toast replaces the old", () => {
    const shadow = host();
    const toast = actWrapped(
      mountQuickActionToast({ shadow, onViewInConversation: () => undefined }),
    );

    const gen1 = toast.begin(base);
    expect(shadow.querySelectorAll("[data-rh-quick-toast]")).toHaveLength(1);
    expect(shadow.querySelector("[data-rh-quick-toast-progress]")).not.toBeNull();

    // A second action REPLACES the first (never stacks).
    const gen2 = toast.begin({ ...base, actionLabel: "Tóm tắt" });
    expect(shadow.querySelectorAll("[data-rh-quick-toast]")).toHaveLength(1);
    expect(shadow.querySelector("[data-rh-quick-toast]")!.textContent).toContain("Tóm tắt");
    expect(gen2).not.toBe(gen1);
  });

  it("update streams text into the body; a STALE generation is a no-op", () => {
    const shadow = host();
    const toast = actWrapped(
      mountQuickActionToast({ shadow, onViewInConversation: () => undefined }),
    );

    const gen = toast.begin(base);
    toast.update(gen, { ...base, text: "Chương này" });
    expect(shadow.querySelector("[data-rh-quick-toast-body]")!.textContent).toBe("Chương này");

    toast.dismiss();
    toast.update(gen, { ...base, text: "sau khi đóng" });
    expect(shadow.querySelector("[data-rh-quick-toast]")).toBeNull();

    // New toast invalidates the previous runner's token entirely.
    const newGen = toast.begin(base);
    toast.update(gen, { ...base, text: "runner cũ" });
    expect(shadow.querySelector("[data-rh-quick-toast-body]")!.textContent).not.toBe("runner cũ");
    expect(newGen).not.toBe(gen);
  });

  it("dismiss clears the toast; closing does not throw while streaming", () => {
    const shadow = host();
    const toast = actWrapped(
      mountQuickActionToast({ shadow, onViewInConversation: () => undefined }),
    );
    toast.begin(base);
    expect(toast.isVisible()).toBe(true);
    toast.dismiss();
    expect(toast.isVisible()).toBe(false);
    expect(shadow.querySelector("[data-rh-quick-toast]")).toBeNull();
  });
});

describe("settled states & actions", () => {
  it("done state swaps the progress bar for view-in-conversation + thumbs", async () => {
    const onView = vi.fn();
    const shadow = host();
    const toast = actWrapped(mountQuickActionToast({ shadow, onViewInConversation: onView }));

    const gen = toast.begin(base);
    toast.update(gen, {
      ...base,
      status: "done",
      text: "Kết quả hoàn chỉnh",
      messageId: "msg-1",
    });

    expect(shadow.querySelector("[data-rh-quick-toast-progress]")).toBeNull();
    const open = shadow.querySelector<HTMLButtonElement>("[data-rh-quick-toast-open]");
    expect(open).not.toBeNull();
    fireEvent.click(open!);
    expect(onView).toHaveBeenCalledTimes(1);
    // Opening the conversation dismisses the toast as well.
    await waitFor(() => expect(shadow.querySelector("[data-rh-quick-toast]")).toBeNull());
  });

  it("G3: an open-settings error renders a button that opens the portal vault", () => {
    const openSpy = vi.spyOn(window, "open").mockReturnValue(null);
    const shadow = host();
    const toast = actWrapped(mountQuickActionToast({ shadow, onViewInConversation: () => undefined }));

    const gen = toast.begin(base);
    toast.update(gen, {
      ...base,
      status: "error",
      errorDetail: "Chưa có API key đang bật cho provider này.",
      errorAction: "open-settings",
    });

    const button = shadow.querySelector<HTMLButtonElement>("[data-rh-quick-toast-settings]");
    expect(button).not.toBeNull();
    fireEvent.click(button!);
    expect(openSpy).toHaveBeenCalledWith(expect.stringContaining("/settings"), "_blank", "noopener");
    openSpy.mockRestore();
  });

  it("G3: plain errors render no settings button", () => {
    const shadow = host();
    const toast = actWrapped(mountQuickActionToast({ shadow, onViewInConversation: () => undefined }));
    const gen = toast.begin(base);
    toast.update(gen, { ...base, status: "error", errorDetail: "Upstream lỗi" });
    expect(shadow.querySelector("[data-rh-quick-toast-settings]")).toBeNull();
  });

  it("thumbs POST /ai/feedback exactly once per rating (optimistic)", async () => {
    const shadow = host();
    const toast = actWrapped(
      mountQuickActionToast({ shadow, onViewInConversation: () => undefined }),
    );
    const gen = toast.begin(base);
    toast.update(gen, { ...base, status: "done", text: "xong", messageId: "msg-9" });

    fireEvent.click(shadow.querySelector("[data-rh-quick-toast-thumb-up]")!);
    await waitFor(() =>
      expect(api).toHaveBeenCalledWith("/ai/feedback", {
        method: "POST",
        json: { message_id: "msg-9", rating: "helpful" },
      }),
    );
    // Re-click = no-op (upsert semantics).
    fireEvent.click(shadow.querySelector("[data-rh-quick-toast-thumb-up]")!);
    expect(api).toHaveBeenCalledTimes(1);
  });

  it("error state keeps the partial text and shows the detail alert", () => {
    const shadow = host();
    const toast = actWrapped(
      mountQuickActionToast({ shadow, onViewInConversation: () => undefined }),
    );
    const gen = toast.begin(base);
    toast.update(gen, {
      ...base,
      status: "error",
      text: "Phần đầu của câu trả",
      errorDetail: "Key bị từ chối",
    });

    expect(shadow.querySelector("[data-rh-quick-toast-body]")!.textContent).toBe(
      "Phần đầu của câu trả",
    );
    expect(shadow.querySelector("[role=alert]")!.textContent).toContain("Key bị từ chối");
  });
});

describe("scroll-away auto-hide (Spec v2 §3.3)", () => {
  it("dismisses when the host page scrolls ~240px, stream keeps running", () => {
    const shadow = host();
    const toast = actWrapped(
      mountQuickActionToast({ shadow, onViewInConversation: () => undefined }),
    );
    const gen = toast.begin(base);

    Object.defineProperty(window, "scrollY", { value: 100, configurable: true });
    fireEvent.scroll(window);
    expect(toast.isVisible()).toBe(true); // below threshold
    toast.update(gen, { ...base, text: "vẫn đang stream" });

    Object.defineProperty(window, "scrollY", { value: 400, configurable: true });
    fireEvent.scroll(window);
    expect(toast.isVisible()).toBe(false);
    // The runner's next token is a no-op (stale generation).
    toast.update(gen, { ...base, text: "bị bỏ" });
    expect(shadow.querySelector("[data-rh-quick-toast]")).toBeNull();
  });
});
