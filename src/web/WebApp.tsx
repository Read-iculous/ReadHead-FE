/**
 * Web portal application shell (FE-20). Routed via `WebRouter` (Spec v2 route
 * map). Owns the §6 session lifecycle: boot-time silent refresh + `GET
 * /users/me`, and the bfcache restore re-check (`pageshow`, `persisted`) so a
 * restored page never shows protected content under a dead session.
 */
import { useEffect } from "react";
import { WebRouter } from "./router";
import { useWebAuthStore } from "./auth/useWebAuthStore";
import { WebSurfaceTheme } from "./WebSurfaceTheme";

export function WebApp() {
  const boot = useWebAuthStore((state) => state.boot);

  useEffect(() => {
    void boot();
    const onBfcacheRestore = (event: PageTransitionEvent): void => {
      if (event.persisted) void boot(); // re-check auth before accepting interaction
    };
    window.addEventListener("pageshow", onBfcacheRestore);
    return () => window.removeEventListener("pageshow", onBfcacheRestore);
  }, [boot]);

  return (
    <>
      <WebSurfaceTheme />
      <WebRouter />
    </>
  );
}
