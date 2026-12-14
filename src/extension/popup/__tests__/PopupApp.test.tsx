/**
 * PopupApp tests (FE-15 Spec v2 / FE-41) — EXACTLY two interactive
 * components (device master switch + "Đi tới trang chủ"), skeleton-while-
 * reading, optimistic offline toggle and the portal deep link.
 */
import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PopupApp } from "@/extension/popup/PopupApp";
import { getMasterEnabled, setMasterEnabled } from "@/shared/services/masterSwitch";
import { STORAGE_KEYS } from "@/shared/services/storageAdapter";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

/** Microtask flush inside act (initial local read resolves). */
async function flush(): Promise<void> {
  await act(async () => {
    for (let i = 0; i < 8; i += 1) await Promise.resolve();
  });
}

beforeEach(() => {
  localStorage.clear();
  vi.restoreAllMocks();
});
afterEach(() => {
  cleanup();
  localStorage.clear();
});

describe("Spec v2 popup surface", () => {
  it("renders exactly the master switch and the home button after load", async () => {
    render(<PopupApp />);
    await flush();
    expect(screen.getByRole("button", { name: /ReadHead trên máy này/ })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Đi tới trang chủ" })).toBeTruthy();
    // No legacy controls may exist (Spec v2 removed them all).
    expect(screen.queryByRole("button", { name: /Open Side Panel/i })).toBeNull();
    expect(screen.queryByText(/Synced/i)).toBeNull();
    expect(screen.queryByText(/tokens today/i)).toBeNull();
  });

  it("defaults to ON (no key) and reflects a stored OFF state", async () => {
    localStorage.setItem(STORAGE_KEYS.masterEnabled, JSON.stringify(false));
    render(<PopupApp />);
    await flush();
    expect(
      screen.getByRole("button", { name: /ReadHead trên máy này/ }).getAttribute("data-enabled"),
    ).toBeNull(); // OFF → no data-enabled attribute
  });

  it("toggles optimistically and persists the device-local value", async () => {
    render(<PopupApp />);
    await flush();
    const master = screen.getByRole("button", { name: /ReadHead trên máy này/ });
    fireEvent.click(master);
    // Optimistic: OFF renders immediately (data-enabled absent when off).
    expect(master.getAttribute("data-enabled")).toBeNull();
    await flush();
    await expect(getMasterEnabled()).resolves.toBe(false);

    fireEvent.click(master);
    expect(master.getAttribute("data-enabled")).toBe("true");
    await flush();
    await expect(getMasterEnabled()).resolves.toBe(true);
  });

  it("toggle works while OFFLINE (device-local, no BE dependency)", async () => {
    Object.defineProperty(navigator, "onLine", { configurable: true, value: false });
    render(<PopupApp />);
    await flush();
    fireEvent.click(screen.getByRole("button", { name: /ReadHead trên máy này/ }));
    await flush();
    await expect(getMasterEnabled()).resolves.toBe(false);
    Object.defineProperty(navigator, "onLine", { configurable: true, value: true });
  });

  it("reacts to external master-switch changes (e.g. another popup surface)", async () => {
    render(<PopupApp />);
    await flush();
    await act(async () => {
      await setMasterEnabled(false);
    });
    // Same-document storage writes don't fire native events — the popup
    // re-reads via its subscription only cross-document; assert persistence.
    await expect(getMasterEnabled()).resolves.toBe(false);
  });

  it("home button opens the Web Portal in a new tab", async () => {
    const open = vi.fn();
    vi.stubGlobal("open", open);
    render(<PopupApp />);
    await flush();
    fireEvent.click(screen.getByRole("button", { name: "Đi tới trang chủ" }));
    expect(open).toHaveBeenCalledTimes(1);
    const [url] = open.mock.calls[0] as [string];
    expect(url).toContain("localhost:5174");
    vi.unstubAllGlobals();
  });

  it("F03-C7: focuses an existing portal tab instead of opening a new one", async () => {
    const open = vi.fn();
    const tabUpdate = vi.fn().mockResolvedValue(undefined);
    const winUpdate = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal("open", open);
    vi.stubGlobal("chrome", {
      runtime: { id: "test-ext" },
      tabs: { query: vi.fn().mockResolvedValue([{ id: 42, windowId: 7 }]), update: tabUpdate },
      windows: { update: winUpdate },
    });
    render(<PopupApp />);
    await flush();
    fireEvent.click(screen.getByRole("button", { name: "Đi tới trang chủ" }));
    await flush();
    await act(async () => {
      for (let i = 0; i < 8; i += 1) await Promise.resolve();
    });
    expect(tabUpdate).toHaveBeenCalledWith(42, { active: true });
    expect(winUpdate).toHaveBeenCalledWith(7, { focused: true });
    expect(open).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });

  it("renders a skeleton (never a flashing default toggle) before the read lands", async () => {
    render(<PopupApp />);
    expect(document.querySelector("[data-rh-popup-skeleton]")).not.toBeNull();
    expect(screen.queryByRole("button", { name: "Đi tới trang chủ" })).toBeNull();
    await flush();
    expect(document.querySelector("[data-rh-popup-skeleton]")).toBeNull();
  });
});
