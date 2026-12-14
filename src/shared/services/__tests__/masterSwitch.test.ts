/**
 * masterSwitch tests (FE-15/FE-41) — device-local persistence (default ON,
 * fail-open on storage hiccups), coercion and the subscription contract.
 * jsdom → web adapter (localStorage) + native storage events.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  coerceMasterEnabled,
  getMasterEnabled,
  setMasterEnabled,
  subscribeMasterEnabled,
} from "@/shared/services/masterSwitch";
import { STORAGE_KEYS } from "@/shared/services/storageAdapter";

const KEY = STORAGE_KEYS.masterEnabled;

beforeEach(() => {
  localStorage.clear();
});
afterEach(() => {
  localStorage.clear();
});

describe("coercion", () => {
  it("treats everything except explicit false as enabled (fail-open)", () => {
    expect(coerceMasterEnabled(undefined)).toBe(true);
    expect(coerceMasterEnabled(null)).toBe(true);
    expect(coerceMasterEnabled(true)).toBe(true);
    expect(coerceMasterEnabled("yes")).toBe(true);
    expect(coerceMasterEnabled(false)).toBe(false);
  });
});

describe("get/set (device-local, works offline)", () => {
  it("defaults to ON when the key is absent", async () => {
    await expect(getMasterEnabled()).resolves.toBe(true);
  });

  it("round-trips OFF and ON", async () => {
    await setMasterEnabled(false);
    await expect(getMasterEnabled()).resolves.toBe(false);
    await setMasterEnabled(true);
    await expect(getMasterEnabled()).resolves.toBe(true);
  });

  it("survives corrupt values (reads ON, never throws)", async () => {
    localStorage.setItem(KEY, "not-json");
    await expect(getMasterEnabled()).resolves.toBe(true);
  });
});

describe("subscribeMasterEnabled", () => {
  it("fires with the coerced value on a matching storage event", () => {
    const listener = vi.fn();
    const unsubscribe = subscribeMasterEnabled(listener);

    window.dispatchEvent(
      new StorageEvent("storage", { key: KEY, newValue: JSON.stringify(false) }),
    );
    expect(listener).toHaveBeenCalledWith(false);

    window.dispatchEvent(
      new StorageEvent("storage", { key: KEY, newValue: JSON.stringify(true) }),
    );
    expect(listener).toHaveBeenLastCalledWith(true);

    unsubscribe();
  });

  it("treats a cleared key (newValue null) as enabled", () => {
    const listener = vi.fn();
    const unsubscribe = subscribeMasterEnabled(listener);

    window.dispatchEvent(new StorageEvent("storage", { key: KEY, newValue: null }));
    expect(listener).toHaveBeenCalledWith(true);

    unsubscribe();
  });

  it("ignores other keys and stops after unsubscribe", () => {
    const listener = vi.fn();
    const unsubscribe = subscribeMasterEnabled(listener);

    window.dispatchEvent(
      new StorageEvent("storage", { key: "readhead_settings", newValue: "{}" }),
    );
    expect(listener).not.toHaveBeenCalled();

    unsubscribe();
    window.dispatchEvent(
      new StorageEvent("storage", { key: KEY, newValue: JSON.stringify(false) }),
    );
    expect(listener).not.toHaveBeenCalled();
  });
});
