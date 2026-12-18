/**
 * G6 — the closed overlay host carries `data-theme`, so the in-page UI
 * (selection menu, toasts, hint chip, highlight popover, bubble launcher)
 * flips to the dark token set together with the account's `ui_theme`.
 */
import { afterEach, describe, expect, it } from "vitest";
import { attachOverlay, setOverlayTheme } from "../shadowRoot";
import { readFileSync } from "node:fs";
import path from "node:path";

const shadowStyles = readFileSync(path.resolve(process.cwd(), "src/shared/styles/shadow-dom.css"), "utf-8");

afterEach(() => {
  setOverlayTheme("light");
});

describe("overlay theme (G6)", () => {
  it("binds the light theme on a fresh overlay host by default", () => {
    const { host } = attachOverlay();
    expect(host.getAttribute("data-theme")).toBe("light");
    expect(host.getAttribute("data-contrast")).toBe("normal");
  });

  it("flips the live host when the theme changes", () => {
    const { host } = attachOverlay();
    setOverlayTheme("dark");
    expect(host.getAttribute("data-theme")).toBe("dark");
    setOverlayTheme("light");
    expect(host.getAttribute("data-theme")).toBe("light");
  });

  it("keeps the chosen theme when the page wipes and the host is recreated", () => {
    setOverlayTheme("dark");
    attachOverlay().host.remove();
    const { host } = attachOverlay();
    expect(host.isConnected).toBe(true);
    expect(host.getAttribute("data-theme")).toBe("dark");
  });

  it("ships dark status colours for the overlay", () => {
    expect(shadowStyles).toMatch(/:host\(\[data-theme="dark"\]\)\s*\{[^}]*--rh-status-error/);
  });
});
