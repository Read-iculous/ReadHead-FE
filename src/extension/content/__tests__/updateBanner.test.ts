/**
 * F03-C1 unit coverage — "Extension was updated" banner (§10.1).
 *
 * Live behavior (extension reload under an open tab) is exercised by the
 * batch B probe; these tests pin the DOM contract: top-frame only,
 * idempotent, status role, two buttons (reload + dismiss), dismiss removes.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { initI18n } from "@/shared/i18n";
import {
  UPDATE_BANNER_ATTR,
  mountExtensionUpdateBanner,
} from "@/extension/content/updateBanner";

initI18n();

function banner(): Element | null {
  return document.querySelector(`[${UPDATE_BANNER_ATTR}]`);
}

function removeAllBanners(): void {
  document
    .querySelectorAll(`[${UPDATE_BANNER_ATTR}]`)
    .forEach((el) => el.remove());
  document.documentElement.removeAttribute("data-rh-update-banner-dismissed");
}

describe("updateBanner (F03-C1, §10.1)", () => {
  beforeEach(() => {
    removeAllBanners();
  });

  afterEach(() => {
    removeAllBanners();
  });

  it("mounts a status-role banner with reload + dismiss buttons", () => {
    mountExtensionUpdateBanner();

    const mounted = banner();
    expect(mounted).not.toBeNull();
    expect(mounted?.getAttribute("role")).toBe("status");
    expect(mounted?.querySelectorAll("button")).toHaveLength(2);
    // Text is non-empty in every language state (defaultValue fallback).
    expect(mounted?.textContent?.trim().length ?? 0).toBeGreaterThan(0);
  });

  it("is idempotent — a second call never duplicates the banner", () => {
    mountExtensionUpdateBanner();
    mountExtensionUpdateBanner();

    expect(document.querySelectorAll(`[${UPDATE_BANNER_ATTR}]`)).toHaveLength(1);
  });

  it("does not mount inside an iframe (top-frame only)", () => {
    const descriptor = Object.getOwnPropertyDescriptor(window, "top");
    Object.defineProperty(window, "top", {
      configurable: true,
      get: () => ({}), // an iframe's window.top is the parent window object
    });
    try {
      mountExtensionUpdateBanner();
      expect(banner()).toBeNull();
    } finally {
      if (descriptor) Object.defineProperty(window, "top", descriptor);
    }
  });

  it("dismiss button removes the banner", () => {
    mountExtensionUpdateBanner();
    const buttons = banner()?.querySelectorAll("button");
    (buttons?.[1] as HTMLButtonElement | undefined)?.click();

    expect(banner()).toBeNull();
  });

  it("stays dismissed — later failing calls never re-mount it (user report 2026-12-16)", () => {
    mountExtensionUpdateBanner();
    const buttons = banner()?.querySelectorAll("button");
    (buttons?.[1] as HTMLButtonElement | undefined)?.click();
    expect(banner()).toBeNull();

    // Dead content-script generations keep failing guarded calls (dwell
    // beacons, sync flushes) — every failure re-invokes the mount handler.
    mountExtensionUpdateBanner();
    mountExtensionUpdateBanner();

    expect(banner()).toBeNull();
  });
});
