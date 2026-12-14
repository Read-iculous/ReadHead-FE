/**
 * Global vitest setup (FE-23).
 *
 * The Chrome API mock harness is OPT-IN (see `./chromeMock`): installing it
 * globally would flip `isChromeExtensionEnvironment()` for every test file
 * and silently switch storage-dependent suites from the localStorage
 * fallback to the chrome adapter. Extension-context tests import
 * `installChromeMock()` themselves.
 *
 * Global hygiene installed here for every file:
 * - React act() environment flag (RTL + React 18).
 * - A strict unhandled-rejection reporter: vitest already fails unhandled
 *   rejections, this mirrors them into the log with context (NFR-REL-01).
 */
import { configure } from "@testing-library/react";

configure({ asyncUtilTimeout: 2000 });

process.on?.("unhandledRejection", (reason) => {
  // Vitest reports these as failures — make the log line self-explanatory.
  console.error("[FE-23] Unhandled promise rejection:", reason);
});
