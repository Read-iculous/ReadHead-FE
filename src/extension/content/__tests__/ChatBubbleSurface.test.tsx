/**
 * FE-34 — ChatBubbleSurface: launcher ↔ iframe controller inside the closed
 * shadow (bubble mode, Spec v2 §3.6) with per-tab state persistence.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup } from "@testing-library/react";
import {
  chatBubbleStateKey,
  mountChatBubbleSurface,
  restoreChatBubbleSurface,
} from "@/extension/content/ChatBubbleSurface";
import {
  setStorageAdapter,
  type KvStorage,
} from "@/shared/services/storageAdapter";

const BUBBLE_URL = "chrome-extension://testext/src/extension/chatsurface/index.html";

function mapAdapter(): KvStorage {
  const map = new Map<string, unknown>();
  return {
    async get<T>(key: string) {
      return (map.get(key) as T | undefined) ?? null;
    },
    async set<T>(key: string, value: T) {
      map.set(key, value);
    },
    async remove(key: string) {
      map.delete(key);
    },
    async keys() {
      return [...map.keys()];
    },
  };
}

function host(): { shadow: ShadowRoot; container: HTMLElement } {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const shadow = container.attachShadow({ mode: "open" });
  return { shadow, container };
}

let adapter: KvStorage;

beforeEach(() => {
  document.body.innerHTML = "";
  adapter = mapAdapter();
  setStorageAdapter(adapter);
  vi.stubGlobal("chrome", {
    runtime: { getURL: (path: string) => `chrome-extension://testext/${path}` },
  });
});

afterEach(() => {
  cleanup();
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
});

describe("mount lifecycle (Spec v2 §3.6)", () => {
  it("starts collapsed: launcher only, no iframe", () => {
    const { shadow } = host();
    let controller!: ReturnType<typeof mountChatBubbleSurface>;
    act(() => {
      controller = mountChatBubbleSurface({ shadow, tabId: 7, url: BUBBLE_URL });
    });

    expect(controller.isMounted()).toBe(true);
    expect(controller.isOpen()).toBe(false);
    expect(shadow.querySelector("[data-rh-chat-launcher]")).not.toBeNull();
    expect(shadow.querySelector("[data-rh-chat-iframe]")).toBeNull();
  });

  it("open() mounts the iframe with the chat-surface URL; collapse() removes it", () => {
    const { shadow } = host();
    let controller!: ReturnType<typeof mountChatBubbleSurface>;
    act(() => {
      controller = mountChatBubbleSurface({ shadow, tabId: 7, url: BUBBLE_URL });
    });

    act(() => controller.open());
    expect(controller.isOpen()).toBe(true);
    const iframe = shadow.querySelector<HTMLIFrameElement>("[data-rh-chat-iframe]");
    expect(iframe).not.toBeNull();
    expect(iframe!.src).toBe(BUBBLE_URL);
    expect(shadow.querySelector("[data-rh-chat-launcher]")).toBeNull();

    // The collapse control docks at the panel's top edge.
    expect(shadow.querySelector("[data-rh-chat-collapse]")).not.toBeNull();

    act(() => controller.collapse());
    expect(controller.isOpen()).toBe(false);
    expect(shadow.querySelector("[data-rh-chat-iframe]")).toBeNull();
    expect(shadow.querySelector("[data-rh-chat-launcher]")).not.toBeNull();
  });

  it("close() unmounts EVERYTHING without a persistence write (mode switch)", async () => {
    const { shadow } = host();
    let controller!: ReturnType<typeof mountChatBubbleSurface>;
    act(() => {
      controller = mountChatBubbleSurface({ shadow, tabId: 7, url: BUBBLE_URL });
    });

    act(() => controller.open());
    controller.close();
    expect(controller.isMounted()).toBe(false);
    expect(shadow.querySelector("[data-rh-chat-bubble]")).toBeNull();

    // No state write raced the teardown: the key only holds the open write.
    await vi.waitFor(async () => {
      const state = await adapter.get<{ expanded: boolean }>(chatBubbleStateKey(7));
      expect(state?.expanded).toBe(true); // from open(); close() never overwrites
    });
  });

  it("persisting is fire-and-forget — a storage failure never breaks the UI", () => {
    setStorageAdapter({
      ...mapAdapter(),
      async set() {
        throw new Error("quota");
      },
    });
    const { shadow } = host();
    let controller!: ReturnType<typeof mountChatBubbleSurface>;
    act(() => {
      controller = mountChatBubbleSurface({ shadow, tabId: 1, url: BUBBLE_URL });
    });
    act(() => controller.open());
    expect(shadow.querySelector("[data-rh-chat-iframe]")).not.toBeNull();
  });
});

describe("state persistence (nhớ trạng thái)", () => {
  it("open/collapse writes `readhead.chatsurface.<tabId>`", async () => {
    const { shadow } = host();
    let controller!: ReturnType<typeof mountChatBubbleSurface>;
    act(() => {
      controller = mountChatBubbleSurface({ shadow, tabId: 42, url: BUBBLE_URL });
    });

    act(() => controller.open());
    await vi.waitFor(async () => {
      await expect(adapter.get(chatBubbleStateKey(42))).resolves.toEqual({ expanded: true });
    });

    act(() => controller.collapse());
    await vi.waitFor(async () => {
      await expect(adapter.get(chatBubbleStateKey(42))).resolves.toEqual({ expanded: false });
    });
  });

  it("restore re-opens the bubble when the persisted state is expanded", async () => {
    await adapter.set(chatBubbleStateKey(9), { expanded: true });
    const { shadow } = host();

    let controller: Awaited<ReturnType<typeof restoreChatBubbleSurface>> = null;
    await act(async () => {
      controller = await restoreChatBubbleSurface({ shadow, tabId: 9, url: BUBBLE_URL });
    });
    expect(controller).not.toBeNull();
    expect(controller!.isOpen()).toBe(true);
    expect(shadow.querySelector("[data-rh-chat-iframe]")).not.toBeNull();
  });

  it("restore starts collapsed when nothing is persisted (fresh tab)", async () => {
    const { shadow } = host();
    let controller: Awaited<ReturnType<typeof restoreChatBubbleSurface>> = null;
    await act(async () => {
      controller = await restoreChatBubbleSurface({ shadow, tabId: 10, url: BUBBLE_URL });
    });
    expect(controller!.isOpen()).toBe(false);
  });

  it("restore returns null when no extension URL is available (inert)", async () => {
    const controller = await restoreChatBubbleSurface({ shadow: host().shadow, tabId: 1, url: "" });
    expect(controller).toBeNull();
  });
});

describe("two-way isolation", () => {
  it("the iframe lives inside the closed shadow, never in the host DOM", () => {
    const { shadow, container } = host();
    let controller!: ReturnType<typeof mountChatBubbleSurface>;
    act(() => {
      controller = mountChatBubbleSurface({ shadow, tabId: 3, url: BUBBLE_URL });
    });
    act(() => controller.open());

    const iframe = shadow.querySelector("[data-rh-chat-iframe]")!;
    expect(iframe.getRootNode()).toBe(shadow);
    expect(container.querySelector("[data-rh-chat-iframe]")).toBeNull(); // not light DOM
  });
});
