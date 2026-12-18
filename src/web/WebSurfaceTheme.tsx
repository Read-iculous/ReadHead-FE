import { useLayoutEffect } from "react";
import { useLocation } from "react-router-dom";

/** Reuse the extension's canonical tokens for portal routes. The homepage
 * and public help keep their existing web palette. This attribute selects
 * a visual palette only; it does not change auth, telemetry or saved theme. */
export function WebSurfaceTheme() {
  const { pathname } = useLocation();
  const surface =
    pathname === "/" || pathname === "/docs" || pathname.startsWith("/docs/")
      ? "web"
      : "portal";

  useLayoutEffect(() => {
    const root = document.documentElement;
    const previous = root.getAttribute("data-surface");
    root.setAttribute("data-surface", surface);
    return () => {
      if (previous === null) root.removeAttribute("data-surface");
      else root.setAttribute("data-surface", previous);
    };
  }, [surface]);

  return null;
}
