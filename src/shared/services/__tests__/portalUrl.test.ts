/**
 * portalUrl (F-L12) — portal deep links opened FROM the extension carry the
 * extension's own version as `?ext_version=` so the portal can render the
 * version-drift banner (FE-37/FE-38 contract, MAJOR drift only).
 */
import { describe, expect, it } from "vitest";
import { installChromeMock, uninstallChromeMock } from "@/tests/chromeMock";
import { portalUrl, WEB_PORTAL_URL } from "@/shared/services/config";

describe("portalUrl", () => {
  it("outside the extension: plain deep link, no query", () => {
    expect(portalUrl("/login")).toBe(`${WEB_PORTAL_URL}/login`);
    expect(portalUrl("/settings")).toBe(`${WEB_PORTAL_URL}/settings`);
    expect(portalUrl()).toBe(`${WEB_PORTAL_URL}/`);
  });

  it("inside the extension: attaches ext_version from the manifest", () => {
    installChromeMock();
    try {
      expect(portalUrl("/settings")).toBe(`${WEB_PORTAL_URL}/settings?ext_version=0.1.0`);
      expect(portalUrl("/login")).toBe(`${WEB_PORTAL_URL}/login?ext_version=0.1.0`);
    } finally {
      uninstallChromeMock();
    }
  });
});
